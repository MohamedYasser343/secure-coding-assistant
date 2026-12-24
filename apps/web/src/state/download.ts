import { strToU8, zipSync } from "fflate";
import { basename } from "./project.ts";

/** The project's code: one file as itself, several as a zip. */
export function codeDownload(files: ReadonlyMap<string, string>) {
  const [first, ...more] = files;
  if (first && !more.length) return { name: basename(first[0]), type: "text/plain", content: first[1] };
  const entries = Object.fromEntries([...files].map(([path, content]) => [path, strToU8(content)]));
  return { name: "code.zip", type: "application/zip", content: zipSync(entries) as Uint8Array<ArrayBuffer> };
}

export function download(name: string, type: string, content: string | Uint8Array<ArrayBuffer>) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
