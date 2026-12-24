/** `node apps/web/scripts/figures.ts`, after `pnpm build`: the pictures of the report and slides. */
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "@playwright/test";
import { preview } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = fileURLToPath(new URL("../../../docs/report/figures/", import.meta.url));
await mkdir(out, { recursive: true });

const box = (x: number, y: number, w: number, title: string, lines: string[]) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${40 + lines.length * 17}" rx="8" fill="#eef3fa" stroke="#1f3864"/>` +
  `<text x="${x + w / 2}" y="${y + 23}" text-anchor="middle" font-weight="bold">${title}</text>` +
  lines
    .map(
      (l, i) =>
        `<text x="${x + w / 2}" y="${y + 43 + i * 17}" text-anchor="middle" font-size="12">${l}</text>`,
    )
    .join("");
const arrow = (d: string) =>
  `<path d="${d}" fill="none" stroke="#1f3864" stroke-width="1.5" marker-end="url(#a)"/>`;

const architecture = `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="430" font-family="sans-serif" font-size="14" fill="#111">
<defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L10 5L0 10z" fill="#1f3864"/></marker></defs>
${box(40, 15, 300, "apps/web (browser)", ["upload, editor, findings, export", "engine runs in a Web Worker"])}
${box(420, 15, 300, "apps/cli (Node)", ["reads a directory", "text, JSON, HTML; --fail-on"])}
${box(40, 140, 680, "packages/engine: analyze(files) → ScanResult", [])}
${box(60, 195, 150, "project/", ["virtual files", "TypeScript program", "import resolution"])}
${box(230, 195, 150, "taint/", ["sources, flow", "guards", "function summaries"])}
${box(400, 195, 150, "rules/", ["11 rules: sinks,", "sanitizers,", "explanations"])}
${box(570, 195, 150, "findings/", ["fingerprints", "suppression", "resolved"])}
${box(230, 340, 300, "packages/report", ["ScanResult → JSON and HTML"])}
${arrow("M190 89 V138")}${arrow("M570 89 V138")}${arrow("M210 232 H228")}${arrow("M400 232 H382")}${arrow("M390 268 V338")}
</svg>`;

const server = await preview({ root, preview: { port: 4179, strictPort: true } });
const browser = await chromium.launch(process.env["CI"] ? {} : { channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 760 },
    deviceScaleFactor: 2,
    colorScheme: "light",
  });
  await page.setContent(`<body style="margin:0;background:#fff">${architecture}</body>`);
  await page.locator("svg").screenshot({ path: `${out}architecture.png` });

  const scan = async (p: Page) => {
    await p.getByRole("button", { name: "Scan", exact: true }).click();
    await p.getByRole("button", { name: "Scan", exact: true }).waitFor();
    await p.getByRole("status").waitFor({ state: "attached" });
  };
  await page.goto("http://localhost:4179");
  await page.screenshot({ path: `${out}start.png` });
  await page.getByLabel("Load a vulnerable example").selectOption("sql-injection/cross-file");
  await scan(page);
  await page
    .getByRole("region", { name: "Files and findings" })
    .or(page.getByLabel("Files and findings"))
    .getByRole("button", { name: /SQL Injection/ })
    .first()
    .click();
  await page.screenshot({ path: `${out}finding.png` });
  await page.getByText("Files and reports").click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export HTML" }).click();
  const report = await (await download).path();
  const second = await browser.newPage({ viewport: { width: 1000, height: 900 }, deviceScaleFactor: 2 });
  await second.setContent(await readFile(report, "utf8"));
  await second.screenshot({ path: `${out}export.png` });
  await page.goto("http://localhost:4179");
  await page.getByLabel("Load a vulnerable example").selectOption("sql-injection/express-pg");
  await scan(page);
  await page.getByRole("button", { name: /Apply the fixed version|Load the fixed/ }).click();
  await scan(page);
  await page.screenshot({ path: `${out}resolved.png` });
} finally {
  await browser.close();
  await new Promise<void>((done) => server.httpServer.close(() => done()));
}
