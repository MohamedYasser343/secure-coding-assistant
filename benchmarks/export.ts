/**
 * `node benchmarks/export.ts <directory>`: the copy of the repository that may be handed over.
 * No history, and nothing that names a weakness in a live application before its maintainers know.
 */
import { execFileSync } from "node:child_process";
import { cp, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Under disclosure hold (see ground-truth/README.md), and the test that has to name what is held. */
const HELD =
  /^benchmarks\/(ground-truth\/openuserjs[\w.-]*|results\/\w+\/openuserjs\.json|triage\/openuserjs\.csv|test\/export\.test\.ts)$/;

const root = fileURLToPath(new URL("..", import.meta.url));

export const submissionFiles = (): string[] =>
  execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter((file) => file && !HELD.test(file));

async function main([target]: string[]): Promise<void> {
  if (!target) throw new Error("usage: node benchmarks/export.ts <directory>");
  const out = resolve(target);
  await mkdir(out, { recursive: false });
  for (const file of submissionFiles()) {
    await mkdir(dirname(join(out, file)), { recursive: true });
    await cp(join(root, file), join(out, file));
  }
  console.log(`copied to ${out}; add docs/delivery/demo/demo.webm if you want the video in it`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.argv.slice(2));
