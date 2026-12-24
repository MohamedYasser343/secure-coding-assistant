import { MAX_TOTAL_BYTES, wanted } from "./entries.ts";
import type { Upload } from "./types.ts";

export interface Picked {
  path: string;
  size: number;
  text(): Promise<string>;
}

/** `folder`: the paths start with the chosen folder's own name, which is not part of the project. */
export async function readFiles(list: Picked[], folder: boolean): Promise<Upload> {
  const upload: Upload = { files: new Map(), skipped: [] };
  let total = 0;
  for (const file of list) {
    const path = folder ? file.path.slice(file.path.indexOf("/") + 1) : file.path;
    if (!wanted(upload, path, file.size)) continue;
    total += file.size;
    if (total > MAX_TOTAL_BYTES) throw new Error("the files are over 100 MB together");
    upload.files.set(path, await file.text());
  }
  return upload;
}
