/** The rules folder and zip uploads share: which entries are read at all. */
import { CODE, MAX_DATA_BYTES, pathKind } from "@sca/engine/files";
import type { Upload } from "./types.ts";

export const MB = 1024 * 1024;
/** Of all that is read, together. */
export const MAX_TOTAL_BYTES = 100 * MB;
/** One file; far above the engine's own limit, so that only absurd files are turned away. */
export const MAX_READ_BYTES = 8 * MB;

/** Whether to read `path`; what is left out and worth mentioning goes into `upload.skipped`. */
export function wanted(upload: Upload, path: string, size: number): boolean {
  if (path.split("/").includes("..")) {
    upload.skipped.push({ file: path, reason: "path leaves the project" });
    return false;
  }
  const kind = pathKind(path);
  const code = CODE.test(path);
  if (kind === "generated" && code) upload.skipped.push({ file: path, reason: "dependency or build output" });
  if (kind !== "read" || (!code && size > MAX_DATA_BYTES)) return false;
  if (size <= MAX_READ_BYTES) return true;
  upload.skipped.push({ file: path, reason: "too large to read" });
  return false;
}
