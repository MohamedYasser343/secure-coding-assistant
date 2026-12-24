import type { Upload } from "./types.ts";

const MAX_ZIP_BYTES = 20 * 1024 * 1024;

export type Unzip = (bytes: Uint8Array) => Promise<Upload>;

export async function openZip(file: File, unzip: Unzip): Promise<Upload> {
  // turned away before it is read into memory
  if (file.size > MAX_ZIP_BYTES) throw new Error("the zip is over 20 MB");
  return unzip(new Uint8Array(await file.arrayBuffer()));
}
