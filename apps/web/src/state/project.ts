import type { SkippedFile, SourceFile } from "@sca/engine";
import type { Upload } from "../upload/types.ts";

export interface Project {
  files: ReadonlyMap<string, string>;
  /** What the upload itself left out; added to every result. */
  uploadSkipped: SkippedFile[];
}

export const toSources = (project: Project): SourceFile[] =>
  [...project.files].map(([path, content]) => ({ path, content }));

export const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/**
 * Picked files added to the project. A bare name that is nowhere at the root means the one file of
 * that name, if there is exactly one.
 */
export function merge(project: Project, upload: Upload): Project & { written: string[] } {
  if (!upload.files.size) throw new Error("none of the picked files can be added");
  const named = new Map<string, string[]>();
  for (const path of project.files.keys()) {
    const name = basename(path);
    named.set(name, [...(named.get(name) ?? []), path]);
  }
  const files = new Map(project.files);
  const written: string[] = [];
  for (const [path, content] of upload.files) {
    const same = !project.files.has(path) && !path.includes("/") ? named.get(path) : undefined;
    const target = same?.length === 1 ? same[0]! : path;
    files.set(target, content);
    written.push(target);
  }
  const replaced = new Set([...written, ...upload.skipped.map((s) => s.file)]);
  return {
    files,
    written,
    uploadSkipped: [...project.uploadSkipped.filter((s) => !replaced.has(s.file)), ...upload.skipped],
  };
}
