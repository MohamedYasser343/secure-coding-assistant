import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { analyze } from "../../../packages/engine/src/index.ts";
import { EXAMPLE_IDS } from "./examples.ts";
import { loadExample, openMenu } from "./helpers.ts";

const ROOT = fileURLToPath(new URL("../../../fixtures", import.meta.url));

function read(directory: string) {
  return readdirSync(directory, { recursive: true, encoding: "utf8" })
    .filter((name) => statSync(join(directory, name)).isFile())
    .map((name) => ({
      path: relative(directory, join(directory, name)),
      content: readFileSync(join(directory, name), "utf8"),
    }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
}

for (const id of EXAMPLE_IDS) {
  test(`${id}: the browser reports what Node reports`, async ({ page }) => {
    await page.goto("/");
    await loadExample(page, id);
    await openMenu(page);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export JSON" }).click();
    const browser = JSON.parse(readFileSync(await (await download).path(), "utf8"));
    const node = analyze(read(join(ROOT, id, "vulnerable")));
    expect({ ...browser, durationMs: 0, scannedFiles: browser.scannedFiles.sort() }).toEqual({
      ...node,
      durationMs: 0,
      scannedFiles: node.scannedFiles.sort(),
    });
  });
}
