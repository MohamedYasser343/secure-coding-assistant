/**
 * `node benchmarks/rulesets.ts`: the names of the Semgrep rules that only p/nodejsscan has, read from the
 * downloaded rulesets, so that the results can be shown with and without what only they report.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CACHE, PROJECTS } from "./fetch.ts";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const used: { name: string; sha256: string }[] = JSON.parse(
  await readFile(here(`./results/semgrep/${PROJECTS[0]!.name}.json`), "utf8"),
).rulesets;

const names = async (ruleset: string) => {
  const text = await readFile(join(CACHE, "semgrep-rules", `${ruleset.slice(2)}.yml`), "utf8");
  const sha256 = createHash("sha256").update(text).digest("hex");
  if (used.find((r) => r.name === ruleset)?.sha256 !== sha256)
    throw new Error(`${ruleset} is not the file the results were made with`);
  return [...text.matchAll(/^- id: (\S+)/gm)].map(([, id]) => id!.split(".").at(-1)!);
};

const others = new Set((await Promise.all(["p/javascript", "p/typescript", "p/secrets"].map(names))).flat());
const only = [...new Set(await names("p/nodejsscan"))].filter((rule) => !others.has(rule)).sort();
await writeFile(here("./results/nodejsscan-only.json"), `${JSON.stringify(only, null, 1)}\n`);
console.log(`${only.length} rules only in p/nodejsscan`);
