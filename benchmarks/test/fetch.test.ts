import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type BenchProject, fetchProject, PROJECTS } from "../fetch.ts";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();

function origin() {
  const repo = mkdtempSync(join(tmpdir(), "origin-"));
  git(repo, "init", "-q");
  writeFileSync(join(repo, "a.js"), "1;\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "one");
  const sha = git(repo, "rev-parse", "HEAD");
  writeFileSync(join(repo, "a.js"), "2;\n");
  git(repo, "commit", "-qam", "two");
  git(repo, "config", "uploadpack.allowAnySHA1InWant", "true");
  return { repo, sha };
}

const project = (repo: string, sha: string): BenchProject => ({
  name: "p",
  repo,
  sha,
  set: "held-out",
  kind: "application",
});

describe("fetchProject", () => {
  it("checks out the pinned commit, not the head of the branch, and can be repeated", async () => {
    const { repo, sha } = origin();
    const cache = mkdtempSync(join(tmpdir(), "cache-"));
    for (let i = 0; i < 2; i++) {
      const directory = await fetchProject(project(repo, sha), cache);
      expect(readFileSync(join(directory, "a.js"), "utf8")).toBe("1;\n");
    }
  });

  it("fails on a commit that does not exist, or a cache at another commit", async () => {
    const { repo, sha } = origin();
    const cache = mkdtempSync(join(tmpdir(), "cache-"));
    await expect(fetchProject(project(repo, "0".repeat(40)), cache)).rejects.toThrow();
    const directory = await fetchProject(project(repo, sha), cache);
    git(directory, "commit", "-qm", "moved", "--allow-empty");
    await expect(fetchProject(project(repo, sha), cache)).rejects.toThrow("expected");
  });

  it("pins every project to a full commit id", () => {
    expect(PROJECTS).toHaveLength(8);
    for (const p of PROJECTS) expect(p.sha, p.name).toMatch(/^[0-9a-f]{40}$/);
    expect(new Set(PROJECTS.map((p) => p.name)).size).toBe(8);
  });
});
