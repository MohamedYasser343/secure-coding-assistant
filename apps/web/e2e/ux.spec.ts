/** Losing work, updating a project, what is shown when it is out of date, drop, menu, theme, phones. */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { loadExample, openMenu, scan } from "./helpers.ts";
import { watch } from "./watch.ts";

const file = (name: string, text: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
const paths = (page: Page) => page.getByRole("list", { name: "Files" }).locator("[data-path]");
const findings = (page: Page) => page.getByRole("list", { name: "Findings" }).getByRole("listitem");
const editorLine = (page: Page) => page.locator(".view-line").first();
const detail = (page: Page) => page.getByRole("region", { name: "Finding detail" });
const question = (page: Page) => page.getByRole("dialog", { name: "Discard your edits?" });

const paste = async (page: Page, code: string) => {
  await page.getByLabel("File name").fill("a.js");
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Open pasted code" }).click();
};
const type = async (page: Page, text: string) => {
  await editorLine(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type(text);
};
const downloadCode = async (page: Page) => {
  await openMenu(page);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download code" }).click();
  const done = await download;
  return { name: done.suggestedFilename(), bytes: readFileSync(await done.path()) };
};
/** Whether closing the page would ask first. */
const warns = (page: Page) =>
  page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("edits are not lost without asking, and downloading keeps them", async ({ page }) => {
  await paste(page, "1;");
  await expect(editorLine(page)).toHaveText("1;");
  await expect.poll(() => warns(page)).toBe(false);
  await type(page, "2;");
  await expect.poll(() => warns(page)).toBe(true);

  await page.getByRole("button", { name: "Open another" }).click();
  await loadExample(page, "sql-injection/express-pg");
  await question(page).getByRole("button", { name: "Keep editing" }).click();
  await page.getByRole("button", { name: "Back to the open project" }).click();
  await expect(editorLine(page)).toHaveText("1;2;");

  await openMenu(page);
  await page.getByLabel("Update files").setInputFiles(file("a.js", "3;"));
  await expect(question(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(question(page)).toBeHidden();
  await expect(editorLine(page)).toHaveText("1;2;");

  const saved = await downloadCode(page);
  expect([saved.name, saved.bytes.toString()]).toEqual(["a.js", "1;2;"]);
  await expect.poll(() => warns(page)).toBe(false);

  await type(page, "4;");
  await openMenu(page);
  await page.getByLabel("Update files").setInputFiles(file("a.js", "5;"));
  await question(page).getByRole("button", { name: "Discard edits" }).click();
  await expect(editorLine(page)).toHaveText("5;");
  await expect.poll(() => warns(page)).toBe(false);
});

test("updating one file keeps the others, and several download as a zip", async ({ page }) => {
  await page.getByLabel("Upload files").setInputFiles([file("a.js", "1;"), file("b.js", "2;")]);
  await openMenu(page);
  await expect(page.getByLabel("Replace with folder")).toBeAttached();
  await expect(page.getByLabel("Replace with zip")).toBeAttached();
  await page.getByLabel("Update files").setInputFiles(file("b.js", "eval(location.hash);"));
  await expect(paths(page)).toHaveText(["a.js", "b.js"]);
  const saved = await downloadCode(page);
  const entries = unzipSync(new Uint8Array(saved.bytes));
  expect(saved.name).toBe("code.zip");
  expect(Object.keys(entries).sort()).toEqual(["a.js", "b.js"]);
  expect(strFromU8(entries["b.js"]!)).toBe("eval(location.hash);");
});

test("opening scans, and a stale finding shows the code as it was scanned", async ({ page }) => {
  await paste(page, "eval(location.hash);");
  await expect(findings(page)).toHaveCount(1);
  await findings(page).getByRole("button").click();
  await expect(detail(page)).toContainText("Your code");
  await editorLine(page).click();
  await page.keyboard.press("Home");
  await page.keyboard.type("const = ;");
  await page.keyboard.press("Enter");
  await page.keyboard.type("let b=2;");
  await page.keyboard.press("Enter");
  await expect(detail(page)).toContainText("Your code when scanned");
  await expect(detail(page).locator("pre").first()).toHaveText("eval(location.hash)");
});

test("an example toggles between its versions and scans each", async ({ page }) => {
  await loadExample(page, "sql-injection/express-pg");
  await expect(findings(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Apply the fixed version" }).click();
  await expect(findings(page)).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Resolved" }).getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: "Back to the vulnerable version" }).click();
  await expect(findings(page)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Apply the fixed version" })).toBeVisible();
});

test("filters say when they hide everything, and can be cleared", async ({ page }) => {
  await loadExample(page, "sql-injection/express-pg");
  await page.getByRole("button", { name: /^critical \d/ }).click();
  await expect(page.getByText("All findings are hidden by the filters.")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(findings(page)).toHaveCount(1);
});

test("the confidence filter hides what is less certain", async ({ page }) => {
  // an unknown call on the way lowers the confidence
  await paste(page, "eval(unknown(location.hash));");
  await expect(findings(page)).toContainText(["low confidence"]);
  await page.getByLabel("Confidence").selectOption("medium");
  await expect(page.getByText("All findings are hidden by the filters.")).toBeVisible();
  await expect(findings(page)).toHaveCount(0);
  await page.getByLabel("Confidence").selectOption("all");
  await expect(findings(page)).toHaveCount(1);
});

test("a scan of no file says why", async ({ page }) => {
  await paste(page, "1;");
  await page.getByLabel("Language").selectOption("typescript");
  await scan(page);
  await expect(page.getByText("No file was scanned.")).toBeVisible();
  await expect(page.getByText("Change Language to scan them.")).toBeVisible();
  await expect(page.getByText(/^No findings/)).toBeHidden();
});

test("many files can be filtered by name", async ({ page }) => {
  const many = Array.from({ length: 12 }, (_, i) =>
    file(`f${i}.js`, i === 3 ? "eval(location.hash);" : "1;"),
  );
  await page.getByLabel("Upload files").setInputFiles(many);
  await expect(findings(page)).toHaveCount(1);
  await expect(
    page.getByRole("list", { name: "Files" }).getByRole("button", { name: /f3\.js/ }),
  ).toContainText("1 finding");
  await page.getByLabel("Filter files").fill("f1");
  await expect(paths(page)).toHaveText(["f1.js", "f10.js", "f11.js"]);
});

/** A drop of files made in the page; the browser gives these no file system entry. */
async function drop(page: Page, files: { name: string; bytes: number[] }[]) {
  const data = await page.evaluateHandle((list) => {
    const transfer = new DataTransfer();
    for (const { name, bytes } of list) transfer.items.add(new File([new Uint8Array(bytes)], name));
    return transfer;
  }, files);
  await page.dispatchEvent("body", "dragenter", { dataTransfer: data });
  await expect(page.getByText("Drop to open the files")).toBeVisible();
  await page.dispatchEvent("body", "drop", { dataTransfer: data });
}

test("dropped files and a dropped zip are opened", async ({ page }) => {
  const problems = watch(page);
  await drop(page, [{ name: "a.js", bytes: [...strToU8("eval(location.hash);")] }]);
  await expect(findings(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Open another" }).click();
  await drop(page, [{ name: "p.zip", bytes: [...zipSync({ "p/z.js": strToU8("1;") })] }]);
  await expect(paths(page)).toHaveText(["z.js"]);
  expect(problems).toEqual([]);
});

test("a dropped folder is read whole, without its dependencies", async ({ page, context }, info) => {
  const root = info.outputPath("project");
  rmSync(root, { recursive: true, force: true });
  for (const directory of ["src", "node_modules/x", ".git"])
    mkdirSync(join(root, directory), { recursive: true });
  // more than one batch of a directory reader
  for (let i = 0; i < 130; i++) writeFileSync(join(root, "src", `f${i}.js`), "1;");
  writeFileSync(join(root, "node_modules/x/index.js"), "1;");
  writeFileSync(join(root, ".git/hook.js"), "1;");
  const session = await context.newCDPSession(page);
  const data = { items: [], files: [root], dragOperationsMask: 1 };
  for (const kind of ["dragEnter", "dragOver", "drop"] as const)
    await session.send("Input.dispatchDragEvent", { type: kind, x: 100, y: 100, data });
  await expect(paths(page)).toHaveCount(130);
});

test("reading is announced while an upload is read", async ({ page }) => {
  await page.evaluate(() => {
    File.prototype.text = () => new Promise(() => {});
  });
  await page.getByLabel("Upload files").setInputFiles(file("a.js", "1;"));
  await expect(page.getByRole("status")).toHaveText("Reading files…");
});

test("the menu closes on Escape, on a click elsewhere and after an action", async ({ page }) => {
  await paste(page, "1;");
  const action = page.getByRole("button", { name: "Export JSON" });
  await openMenu(page);
  await page.keyboard.press("Escape");
  await expect(action).toBeHidden();
  await expect(page.locator("summary")).toBeFocused();
  await openMenu(page);
  await page.getByRole("heading", { name: "Secure Coding Assistant" }).click();
  await expect(action).toBeHidden();
  await openMenu(page);
  const download = page.waitForEvent("download");
  await action.click();
  await download;
  await expect(action).toBeHidden();
});

test("an error can be dismissed, and a refused clipboard is explained", async ({ page }) => {
  await page.getByLabel("Upload files").setInputFiles(file("package.json", "{}"));
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error("no"));
  });
  await loadExample(page, "sql-injection/express-pg");
  await findings(page).getByRole("button").click();
  await page.getByLabel("Reason").fill("test data");
  await page.getByRole("button", { name: "Copy comment" }).click();
  await expect(page.getByText("copy it by hand")).toBeVisible();
});

test("the theme follows the system until chosen", async ({ page }) => {
  const theme = () => page.locator("html").getAttribute("data-theme");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  expect(await theme()).toBe("dark");
  await page.getByRole("button", { name: "Light theme" }).click();
  await page.reload();
  expect(await theme()).toBe("light");
});

test("on a phone the header is small and nothing overflows", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await loadExample(page, "sql-injection/express-pg");
  await expect(findings(page)).toHaveCount(1);
  expect((await page.locator("header").boundingBox())!.height).toBeLessThan(100);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.getByRole("button", { name: "Scan", exact: true })).toBeVisible();
  // a scan that does not end, so that Cancel is in the header too
  await page.evaluate(() => {
    Worker.prototype.postMessage = () => {};
  });
  await page.getByRole("button", { name: "Scan", exact: true }).click();
  await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
  expect((await page.locator("header").boundingBox())!.height).toBeLessThan(100);
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByText("Menu", { exact: true }).click();
  await expect(page.getByLabel("Language")).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply the fixed version" })).toBeVisible();
});
