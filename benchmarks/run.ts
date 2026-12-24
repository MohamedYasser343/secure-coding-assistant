/**
 * `node benchmarks/run.ts sca <development|held-out>`: the command line built from the
 * frozen tag, run on every project of one set. The set must be named, so that nothing
 * scans the held-out projects by accident.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { ScanResult } from "../packages/engine/src/types.ts";
import { CACHE, fetchProject, PROJECTS } from "./fetch.ts";

export const TAG = "eval-v1";

const run = promisify(execFile);
const root = fileURLToPath(new URL("..", import.meta.url));
const sh = async (cwd: string, command: string, ...args: string[]) =>
  (await run(command, args, { cwd, maxBuffer: 512 * 1024 * 1024 })).stdout;

/** The command line of the tag, in its own worktree; `commit` is what was built. */
async function frozenCli(): Promise<{ main: string; commit: string }> {
  const directory = join(CACHE, TAG);
  if (!existsSync(directory)) await sh(root, "git", "worktree", "add", "--detach", directory, TAG);
  const commit = (await sh(directory, "git", "rev-parse", "HEAD")).trim();
  const tagged = (await sh(root, "git", "rev-parse", `${TAG}^{commit}`)).trim();
  const changes = (await sh(directory, "git", "status", "--porcelain")).trim();
  if (commit !== tagged || changes) throw new Error(`${directory} is not a clean copy of ${TAG}`);
  await sh(directory, "pnpm", "install", "--frozen-lockfile");
  await sh(directory, "pnpm", "--filter", "@sca/cli", "build");
  return { main: join(directory, "apps/cli/dist/main.js"), commit };
}

/** Exit code 1 only says that there are findings. */
async function scan(main: string, directory: string): Promise<ScanResult> {
  const output = await sh(directory, process.execPath, main, "scan", ".", "--format", "json").catch(
    (error: { code?: number; stdout?: string; message: string }) => {
      if (error.code !== 1 || !error.stdout) throw new Error(error.message);
      return error.stdout;
    },
  );
  return JSON.parse(output);
}

async function main([tool, set]: string[]): Promise<void> {
  if (tool !== "sca" || (set !== "development" && set !== "held-out"))
    throw new Error("usage: node benchmarks/run.ts sca <development|held-out>");
  const cli = await frozenCli();
  const results = fileURLToPath(new URL("./results/sca", import.meta.url));
  await mkdir(results, { recursive: true });
  for (const project of PROJECTS.filter((p) => p.set === set)) {
    const directory = await fetchProject(project);
    const started = performance.now();
    const result = await scan(cli.main, directory);
    const durationMs = Math.round(performance.now() - started);
    // Places only: no line of third-party code is kept.
    const summary = {
      tool,
      tag: TAG,
      toolCommit: cli.commit,
      project: project.name,
      sha: project.sha,
      durationMs,
      scannedFiles: result.scannedFiles.length,
      skipped: result.skipped,
      suppressed: result.suppressed.length,
      findings: result.findings.map(({ ruleId, severity, confidence, file, line, path }) => ({
        ruleId,
        severity,
        confidence,
        file,
        line,
        path: path.map((step) => ({ file: step.file, line: step.line })),
      })),
      scanned: result.scannedFiles,
    };
    await writeFile(join(results, `${project.name}.json`), `${JSON.stringify(summary, null, 1)}\n`);
    console.log(
      `${project.name}: ${summary.findings.length} findings, ${summary.scannedFiles} files, ` +
        `${summary.skipped.length} skipped, ${(durationMs / 1000).toFixed(1)} s`,
    );
  }
}

await main(process.argv.slice(2));
