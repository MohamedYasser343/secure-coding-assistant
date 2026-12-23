import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { SkippedFile, SourceFile } from "@sca/engine";

const WANTED = /(?:\.(?:[cm]?[jt]s|[jt]sx)|(?:^|[\\/])(?:package|tsconfig)\.json)$/i;
const NEVER_READ = new Set(["node_modules", ".git"]);
/** Far above the engine's own limit, so that only absurd files are turned away unread. */
const MAX_READ_BYTES = 8 * 1024 * 1024;

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Regular files under `root`. Symbolic links are not followed. */
export async function readProject(root: string): Promise<{ files: SourceFile[]; skipped: SkippedFile[] }> {
  const files: SourceFile[] = [];
  const skipped: SkippedFile[] = [];
  const name = (path: string) => relative(root, path).split(sep).join("/");

  async function walk(directory: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(directory, entry.name);
      try {
        if (entry.isDirectory()) {
          if (!NEVER_READ.has(entry.name)) await walk(path);
        } else if (entry.isFile() && WANTED.test(entry.name)) {
          if ((await stat(path)).size > MAX_READ_BYTES)
            skipped.push({ file: name(path), reason: "too large to read" });
          else files.push({ path: name(path), content: await readFile(path, "utf8") });
        }
      } catch (error) {
        skipped.push({ file: name(path), reason: reason(error) });
      }
    }
  }

  await walk(root);
  return { files, skipped };
}
