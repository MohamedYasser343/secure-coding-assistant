/**
 * `node benchmarks/pool.ts <development|held-out>`: every tool's findings on one set, as
 * one sheet per project. Verdicts already in a sheet are kept.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PROJECTS } from "./fetch.ts";
import { fromCsv, type Hit, merge, type Pool, pool, type Tool, toCsv } from "./score.ts";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** The findings of every tool that has results for `project`. */
export async function hitsFor(project: string): Promise<Hit[]> {
  const hits: Hit[] = [];
  for (const tool of ["sca", "semgrep"] satisfies Tool[]) {
    const file = here(`./results/${tool}/${project}.json`);
    if (!existsSync(file)) continue;
    const { findings } = JSON.parse(await readFile(file, "utf8"));
    for (const { ruleId, file: at, line, confidence } of findings)
      hits.push({ tool, project, type: ruleId, file: at, line, confidence });
  }
  return hits;
}

export async function sheet(project: string): Promise<Pool> {
  const pooled = pool(await hitsFor(project));
  const file = here(`./triage/${project}.csv`);
  if (existsSync(file)) pooled.rows = merge(pooled.rows, fromCsv(await readFile(file, "utf8")));
  return pooled;
}

async function main([set]: string[]): Promise<void> {
  if (set !== "development" && set !== "held-out") throw new Error("usage: node benchmarks/pool.ts <set>");
  await mkdir(here("./triage"), { recursive: true });
  for (const { name } of PROJECTS.filter((p) => p.set === set)) {
    const { rows } = await sheet(name);
    await writeFile(here(`./triage/${name}.csv`), toCsv(rows));
    console.log(`${name}: ${rows.length} rows, ${rows.filter((row) => !row.verdict).length} to judge`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.argv.slice(2));
