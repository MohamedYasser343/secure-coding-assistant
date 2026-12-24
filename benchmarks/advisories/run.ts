/**
 * `node benchmarks/advisories/run.ts`: the frozen analyser on each advisory's project,
 * before and after its fix.
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { ScanResult } from "../../packages/engine/src/types.ts";
import { fetchProject } from "../fetch.ts";
import { frozenCli, scan, TAG } from "../run.ts";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const { selection, cases } = JSON.parse(await readFile(here("./cases.json"), "utf8"));
const cli = await frozenCli();

const rows = [];
for (const item of cases) {
  const results: Record<string, ScanResult> = {};
  for (const version of ["vulnerable", "fixed"]) {
    const name = `${item.id}-${version}`;
    const directory = await fetchProject({
      name,
      repo: item.repo,
      sha: item[version],
      set: "held-out",
      kind: "application",
    });
    results[version] = await scan(cli.main, directory);
  }
  /** Findings of the advisory's type in what the fix changed, tests left out. */
  const inFix = (result: ScanResult) =>
    result.findings.filter(
      (f) =>
        f.ruleId === item.type &&
        !/\.(spec|test)\.|(^|\/)(spec|test)\//.test(f.file) &&
        item.files.some((path: string) => f.file === path || f.file.startsWith(`${path}/`)),
    );
  const places = (findings: ScanResult["findings"]) =>
    findings.map((f) => `${f.file}:${f.line}`).join("<br>") || "none";
  const vulnerable = inFix(results.vulnerable!);
  const fixed = inFix(results.fixed!);
  rows.push(
    `| [${item.id}](${item.url}) | ${item.type} | ${places(vulnerable)} | ${places(fixed)} | ` +
      `${vulnerable.length && !fixed.length ? "yes" : "no"} | ${results.vulnerable!.findings.length} |`,
  );
  console.log(rows.at(-1));
}

await writeFile(
  here("./results.md"),
  `# Advisory cases

Analyser at \`${TAG}\`. ${selection}

A case counts as detected only if the vulnerable commit has a finding of the advisory's
type in a file the fix changes, and the fixed commit has none there.

| Advisory | Type | Before the fix | After the fix | Detected | All findings before |
|---|---|---|---|---|---|
${rows.join("\n")}

## Why they were missed

Explanations are the AI assistant's, from reading the code after the run.

${cases.map((c: { id: string; missedBecause?: string }) => `- **${c.id}**: ${c.missedBecause ?? "detected"}`).join("\n")}
`,
);
