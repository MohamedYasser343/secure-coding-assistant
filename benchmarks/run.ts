/**
 * `node benchmarks/run.ts sca <development|held-out>`: the command line built from the
 * frozen tag, run on every project of one set. The set must be named, so that nothing
 * scans the held-out projects by accident.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import type { ScanResult } from "../packages/engine/src/types.ts";
import { CACHE, fetchProject, PROJECTS } from "./fetch.ts";
import { typeOf } from "./semgrep.ts";

export const TAG = "eval-v1";
export const IMAGE = "semgrep/semgrep:1.190.0";
const RULESETS = ["javascript", "typescript", "nodejsscan", "secrets"];

const run = promisify(execFile);
const root = fileURLToPath(new URL("..", import.meta.url));
const sh = async (cwd: string, command: string, ...args: string[]) =>
  (await run(command, args, { cwd, maxBuffer: 512 * 1024 * 1024 })).stdout;

/** The command line of the tag, in its own worktree; `commit` is what was built. */
export async function frozenCli(): Promise<{ main: string; commit: string }> {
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
export async function scan(main: string, directory: string): Promise<ScanResult> {
  const output = await sh(directory, process.execPath, main, "scan", ".", "--format", "json").catch(
    (error: { code?: number; stdout?: string; message: string }) => {
      if (error.code !== 1 || !error.stdout) throw new Error(error.message);
      return error.stdout;
    },
  );
  return JSON.parse(output);
}

/** The registry rulesets, kept outside the repository, with what identifies them. */
async function rulesets(): Promise<{
  directory: string;
  files: { name: string; sha256: string; fetched: string }[];
}> {
  const directory = join(CACHE, "semgrep-rules");
  await mkdir(directory, { recursive: true });
  const files = [];
  for (const name of RULESETS) {
    const path = join(directory, `${name}.yml`);
    if (!existsSync(path)) {
      const response = await fetch(`https://semgrep.dev/c/p/${name}`);
      if (!response.ok) throw new Error(`p/${name}: HTTP ${response.status}`);
      await writeFile(path, await response.text());
    }
    const sha256 = createHash("sha256")
      .update(await readFile(path))
      .digest("hex");
    files.push({ name: `p/${name}`, sha256, fetched: (await stat(path)).mtime.toISOString().slice(0, 10) });
  }
  return { directory, files };
}

/** Semgrep in its image, with no network and the project read-only. */
async function semgrep(set: string): Promise<void> {
  const rules = await rulesets();
  const digest = (
    await sh(root, "docker", "image", "inspect", IMAGE, "--format", "{{index .RepoDigests 0}}")
  ).trim();
  const results = fileURLToPath(new URL("./results/semgrep", import.meta.url));
  await mkdir(results, { recursive: true });
  for (const project of PROJECTS.filter((p) => p.set === set)) {
    const directory = await fetchProject(project);
    const started = performance.now();
    const output = await sh(
      root,
      "docker",
      ...[
        "run",
        "--rm",
        "--network",
        "none",
        "-v",
        `${directory}:/src:ro`,
        "-v",
        `${rules.directory}:/rules:ro`,
      ],
      ...["-w", "/src", IMAGE, "semgrep", "scan", "--json", "--metrics=off", "--disable-version-check"],
      ...RULESETS.flatMap((name) => ["--config", `/rules/${name}.yml`]),
      ".",
    );
    const durationMs = Math.round(performance.now() - started);
    const result = JSON.parse(output);
    // Places and rule names only: no rule text and no line of third-party code.
    const summary = {
      tool: "semgrep",
      image: digest,
      rulesets: rules.files,
      project: project.name,
      sha: project.sha,
      durationMs,
      errors: result.errors.length,
      findings: result.results.map(
        (r: {
          check_id: string;
          path: string;
          start: { line: number };
          end: { line: number };
          extra: { metadata?: { cwe?: unknown } };
        }) => {
          const rule = r.check_id.split(".").at(-1)!;
          return {
            ruleId: typeOf(r.extra.metadata?.cwe, rule),
            rule,
            file: r.path,
            line: r.start.line,
            endLine: r.end.line,
          };
        },
      ),
      scanned: result.paths.scanned,
    };
    await writeFile(join(results, `${project.name}.json`), `${JSON.stringify(summary, null, 1)}\n`);
    console.log(
      `${project.name}: ${summary.findings.length} findings, ${summary.scanned.length} files, ` +
        `${summary.errors} errors, ${(durationMs / 1000).toFixed(1)} s`,
    );
  }
}

async function main([tool, set]: string[]): Promise<void> {
  if ((tool !== "sca" && tool !== "semgrep") || (set !== "development" && set !== "held-out"))
    throw new Error("usage: node benchmarks/run.ts <sca|semgrep> <development|held-out>");
  if (tool === "semgrep") return semgrep(set);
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

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.argv.slice(2));
