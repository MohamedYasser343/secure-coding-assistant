/**
 * The demonstration of docs/delivery/demo/script.md, run and recorded. It fails if a finding that
 * should appear is missing or a correction does not show it as resolved.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";

const at = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const PG = at("fixtures/sql-injection/express-pg/vulnerable");

/** One example for each of the eleven types, and one that crosses files. */
const EXAMPLES: [string, string][] = [
  ["sql-injection/express-pg", "SQL Injection"],
  ["sql-injection/cross-file", "SQL Injection"],
  ["xss/react", "Cross-Site Scripting"],
  ["command-injection/exec", "OS Command Injection"],
  ["code-injection/eval", "Code Injection"],
  ["path-traversal/cross-file", "Path Traversal"],
  ["ssrf/fetch", "Server-Side Request Forgery"],
  ["open-redirect/express", "Open Redirect"],
  ["insecure-deserialization/node-serialize", "Insecure Deserialization"],
  ["prototype-pollution/merge", "Prototype Pollution"],
  ["hardcoded-secret/jwt", "Hardcoded Secret"],
  ["weak-crypto/password-md5", "Weak Cryptography"],
];

const PAUSE = Number(process.env["DEMO_PAUSE"] ?? 1500);

async function caption(page: Page, text: string) {
  await page.evaluate((words) => {
    let bar = document.getElementById("demo-caption");
    if (!bar) {
      bar = document.body.appendChild(document.createElement("div"));
      bar.id = "demo-caption";
      bar.style.cssText =
        "position:fixed;bottom:12px;left:50%;transform:translateX(-50%);z-index:99;padding:8px 18px;" +
        "background:#fde68a;color:#111;font:600 18px sans-serif;border-radius:8px;pointer-events:none";
    }
    bar.textContent = words;
  }, text);
  await page.waitForTimeout(PAUSE);
}

const scan = async (page: Page) => {
  await page.getByRole("button", { name: "Scan", exact: true }).click();
  await page.getByRole("button", { name: "Scan", exact: true }).waitFor();
  await page.getByRole("status").waitFor({ state: "attached" });
};
const findings = (page: Page) => page.getByRole("list", { name: "Findings" }).getByRole("listitem");
const resolved = (page: Page) => page.getByRole("list", { name: "Resolved" }).getByRole("listitem");

test("demonstration", async ({ page }) => {
  await test.step("eleven types: found, explained, corrected, resolved", async () => {
    for (const [index, [id, title]] of EXAMPLES.entries()) {
      await page.goto("/");
      await page.getByLabel("Load a vulnerable example").selectOption(id);
      await caption(page, `${index + 1}/${EXAMPLES.length}  ${title}: scan the vulnerable code`);
      await scan(page);
      const finding = findings(page).filter({ hasText: title }).first();
      await finding.getByRole("button").click();
      const detail = page.getByRole("region", { name: "Finding detail" });
      await expect(detail).toContainText("How to fix it");
      await caption(page, `${title}: where the data comes from, why it matters, how to fix it`);
      await page.getByRole("button", { name: "Apply the fixed version" }).click();
      await scan(page);
      await expect(findings(page)).toHaveCount(0);
      await expect(resolved(page).filter({ hasText: title }).first()).toBeVisible();
      await caption(page, `${title}: corrected, now listed as resolved`);
    }
  });

  await test.step("checking while typing", async () => {
    await page.goto("/");
    await page.getByLabel("File name").fill("live.js");
    await page.getByLabel("Code", { exact: true }).fill("const value = 1;\n");
    await page.getByRole("button", { name: "Open pasted code" }).click();
    await scan(page);
    await expect(findings(page)).toHaveCount(0);
    await page.getByRole("list", { name: "Files" }).getByRole("button").click();
    await caption(page, "Live checking: no Scan button from here");
    await page.locator(".view-line").first().click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("eval(location.hash);", { delay: 90 });
    await expect(findings(page).filter({ hasText: "Code Injection" })).toHaveCount(1);
    await caption(page, "The finding appears while typing");
    // "resolved" is measured from the last full Scan, not from the last keystroke
    await scan(page);
    await page.locator(".view-line").first().click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("JSON.parse(location.hash);", { delay: 90 });
    await expect(findings(page)).toHaveCount(0);
    await expect(resolved(page)).toHaveCount(1);
    await caption(page, "Corrected while typing: resolved since the last Scan");
  });

  await test.step("a folder, and the exported report", async () => {
    await page.goto("/");
    await caption(page, "Upload a project folder");
    await page.getByLabel("Upload folder").setInputFiles(PG);
    await scan(page);
    await expect(findings(page)).toHaveCount(1);
    await findings(page).getByRole("button").click();
    await caption(page, "The finding opens its file and line");
    await page.getByText("Files and reports").click();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export HTML" }).click();
    const report = await readFile(await (await download).path(), "utf8");
    await page.setContent(report);
    await expect(page.getByRole("heading", { name: "Security report" })).toBeVisible();
    await caption(page, "The exported security report");
  });

  await test.step("the command line fails a build", async () => {
    execFileSync("pnpm", ["--filter", "@sca/cli", "build"], { cwd: at("."), stdio: "ignore" });
    const directory = "fixtures/sql-injection/express-pg/vulnerable";
    const args = ["apps/cli/dist/main.js", "scan", directory, "--fail-on", "high"];
    const run = spawnSync(process.execPath, args, { cwd: at("."), encoding: "utf8" });
    // a command line that crashed would also exit with 1
    expect(run.stdout).toContain("sql-injection");
    expect(run.stdout).toContain("1 finding(s), 1 file(s) scanned");
    expect(run.status).toBe(1);
    await page.setContent('<pre style="font:15px monospace;padding:20px;white-space:pre-wrap"></pre>');
    await page.locator("pre").evaluate(
      (pre, text) => {
        pre.textContent = text;
      },
      `$ node ${args.join(" ")}\n\n${run.stdout}\nexit code: ${run.status}`,
    );
    await caption(page, "The same engine on the command line: exit code 1 stops the build");
  });

  const video = page.video();
  await page.close();
  await video?.saveAs(at("docs/delivery/demo/demo.webm"));
});
