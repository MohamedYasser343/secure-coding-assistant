/** What was dragged onto the page: files, folders or one zip. */

import { type Picked, readFiles } from "./read.ts";
import type { Upload } from "./types.ts";
import { openZip, type Unzip } from "./zip-file.ts";

export interface Dropped {
  entries: FileSystemEntry[];
  /** Files the browser gives no entry for. */
  loose: File[];
}

/** Must run inside the drop event: the items are emptied once it returns. */
export function dropped(data: DataTransfer): Dropped {
  const found: Dropped = { entries: [], loose: [] };
  for (const item of data.items) {
    if (item.kind !== "file") continue;
    const entry = item.webkitGetAsEntry?.();
    const file = entry ? null : item.getAsFile();
    if (entry) found.entries.push(entry);
    else if (file) found.loose.push(file);
  }
  return found;
}

const picked = (file: File, path: string): Picked => ({ path, size: file.size, text: () => file.text() });
const fileOf = (entry: FileSystemEntry) =>
  new Promise<File>((done, fail) => (entry as FileSystemFileEntry).file(done, fail));

/** A reader hands out a folder in batches, until an empty one. */
async function childrenOf(entry: FileSystemEntry) {
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const all: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((done, fail) => reader.readEntries(done, fail));
    if (!batch.length) return all;
    all.push(...batch);
  }
}

export async function readDropped({ entries, loose }: Dropped, unzip: Unzip): Promise<Upload> {
  const list: Picked[] = loose.map((file) => picked(file, file.name));
  const unread: Upload["skipped"] = [];
  const walk = async (entry: FileSystemEntry, path: string) => {
    if (entry.isFile) list.push(picked(await fileOf(entry), path));
    else if (entry.name === "node_modules") unread.push({ file: path, reason: "dependency or build output" });
    else if (entry.name !== ".git")
      for (const child of await childrenOf(entry)) await walk(child, `${path}/${child.name}`);
  };

  const only = entries.length + loose.length === 1;
  if (only && (entries[0]?.name ?? loose[0]!.name).toLowerCase().endsWith(".zip") && !entries[0]?.isDirectory)
    return openZip(entries[0] ? await fileOf(entries[0]) : loose[0]!, unzip);

  // one dropped folder is the project; its name is not part of the paths, as with the folder picker
  const project = only && entries[0]?.isDirectory ? entries[0] : undefined;
  if (project)
    for (const child of await childrenOf(project)) await walk(child, `${project.name}/${child.name}`);
  else for (const entry of entries) await walk(entry, entry.name);
  const upload = await readFiles(list, Boolean(project));
  const own = project ? project.name.length + 1 : 0;
  upload.skipped.push(...unread.map((s) => ({ ...s, file: s.file.slice(own) })));
  return upload;
}
