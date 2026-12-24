import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { SkippedFile, SourceFile } from "@sca/engine";
import { CODE, MAX_DATA_BYTES, pathKind } from "@sca/engine/files";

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
        } else if (entry.isFile()) {
          const file = name(path);
          const kind = pathKind(file);
          if (kind === "ignore") continue;
          const code = CODE.test(file);
          if (kind === "generated") {
            if (code) skipped.push({ file, reason: "dependency or build output" });
            continue;
          }
          const { size } = await stat(path);
          if (!code && size > MAX_DATA_BYTES) continue;
          if (size > MAX_READ_BYTES) skipped.push({ file, reason: "too large to read" });
          else files.push({ path: file, content: await readFile(path, "utf8") });
        }
      } catch (error) {
        skipped.push({ file: name(path), reason: reason(error) });
      }
    }
  }

  await walk(root);
  return { files, skipped };
}
