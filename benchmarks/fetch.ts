/** `node benchmarks/fetch.ts`: every project of projects.json, at exactly its pinned commit. */
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

export interface BenchProject {
  name: string;
  repo: string;
  sha: string;
  set: "development" | "held-out";
  kind: "vulnerable-by-design" | "application" | "library";
}

export const PROJECTS: BenchProject[] = JSON.parse(
  readFileSync(new URL("./projects.json", import.meta.url), "utf8"),
);
export const CACHE = fileURLToPath(new URL("./.cache", import.meta.url));

const run = promisify(execFile);
const git = async (cwd: string, ...args: string[]) =>
  (await run("git", args, { cwd, maxBuffer: 16 * 1024 * 1024 })).stdout.trim();

/** The directory holding `project`; throws unless what is there is the pinned commit. */
export async function fetchProject(project: BenchProject, cache = CACHE): Promise<string> {
  const directory = join(cache, project.name);
  if (!existsSync(directory)) {
    await mkdir(directory, { recursive: true });
    try {
      await git(directory, "init", "-q");
      await git(directory, "fetch", "-q", "--depth", "1", project.repo, project.sha);
      await git(directory, "checkout", "-q", "FETCH_HEAD");
    } catch (error) {
      await rm(directory, { recursive: true, force: true });
      throw error;
    }
  }
  const head = await git(directory, "rev-parse", "HEAD");
  if (head !== project.sha) throw new Error(`${project.name}: at ${head}, expected ${project.sha}`);
  return directory;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  for (const project of PROJECTS) {
    await fetchProject(project);
    console.log(`${project.set.padEnd(11)} ${project.name} ${project.sha.slice(0, 8)}`);
  }
}
