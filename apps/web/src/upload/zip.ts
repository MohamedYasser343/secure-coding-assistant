/**
 * Entries are located through the central directory and inflated one by one, counting the bytes that
 * actually come out: the sizes an archive declares for them are never believed.
 */
import { CODE, MAX_DATA_BYTES, normalizePath } from "@sca/engine/files";
import { Inflate } from "fflate";
import { MAX_READ_BYTES, MAX_TOTAL_BYTES, MB, wanted } from "./entries.ts";
import type { Upload } from "./types.ts";

const MAX_ZIP_BYTES = 20 * MB;
const MAX_RATIO = 100;
/** Below this much output, a high ratio is repetitive code, not a bomb. */
const RATIO_FLOOR = 1 * MB;
/** Compressed bytes fed to the inflater at a time; bounds what one step can produce. */
const PIECE = 16 * 1024;

interface Entry {
  name: string;
  method: number;
  encrypted: boolean;
  compressed: number;
  /** As declared; used only to leave more out, never trusted to let something in. */
  declared: number;
  local: number;
}

const unreadable = () => new Error("not a readable zip file");

function directory(bytes: Uint8Array, view: DataView): Entry[] {
  // the end record is last, followed only by a comment of at most 65,535 bytes
  let end = bytes.length - 22;
  while (end >= 0 && end >= bytes.length - 22 - 0xffff && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw unreadable();
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new Error("zip64 archives are not supported");
  const decoder = new TextDecoder();
  const entries: Entry[] = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw unreadable();
    const length = view.getUint16(at + 28, true);
    entries.push({
      encrypted: (view.getUint16(at + 8, true) & 1) !== 0,
      method: view.getUint16(at + 10, true),
      compressed: view.getUint32(at + 20, true),
      declared: view.getUint32(at + 24, true),
      local: view.getUint32(at + 42, true),
      name: decoder.decode(bytes.subarray(at + 46, at + 46 + length)).replaceAll("\\", "/"),
    });
    at += 46 + length + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}

/** The single folder everything is in, with its slash. `src` is part of the project, so it stays. */
function commonRoot(names: string[]): string {
  const first = names[0]?.slice(0, names[0].indexOf("/") + 1);
  if (!first || first === "src/" || first === "../") return "";
  return names.every((name) => name.startsWith(first)) ? first : "";
}

export function readZip(bytes: Uint8Array): Upload {
  if (bytes.length > MAX_ZIP_BYTES) throw new Error("the zip is over 20 MB");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let entries: Entry[];
  try {
    entries = directory(bytes, view);
  } catch (error) {
    // reading past the end of a damaged archive
    throw error instanceof RangeError ? unreadable() : error;
  }
  const files = entries.filter((e) => !e.name.endsWith("/") && !e.name.startsWith("__MACOSX/"));
  const root = commonRoot(files.map((e) => e.name));

  const upload: Upload = { files: new Map(), skipped: [] };
  let total = 0;
  const count = (length: number) => {
    total += length;
    if (total > MAX_TOTAL_BYTES) throw new Error("the zip holds over 100 MB");
    if (total > RATIO_FLOOR && total > bytes.length * MAX_RATIO)
      throw new Error("the zip expands more than 100:1");
  };

  for (const entry of files) {
    const path = normalizePath(entry.name.slice(root.length));
    const code = CODE.test(path);
    if (!wanted(upload, path, code ? 0 : entry.declared)) continue;
    if (entry.encrypted || (entry.method !== 0 && entry.method !== 8)) {
      upload.skipped.push({ file: path, reason: entry.encrypted ? "encrypted" : "unsupported compression" });
      continue;
    }
    const content = contentOf(bytes, view, entry, count, code ? MAX_READ_BYTES : MAX_DATA_BYTES);
    if (content !== undefined) upload.files.set(path, content);
    else if (code) upload.skipped.push({ file: path, reason: "too large to read" });
  }
  return upload;
}

/** `undefined` when the entry turns out larger than `limit`. */
function contentOf(
  bytes: Uint8Array,
  view: DataView,
  entry: Entry,
  count: (length: number) => void,
  limit: number,
): string | undefined {
  const { local } = entry;
  if (local + 30 > bytes.length || view.getUint32(local, true) !== 0x04034b50) throw unreadable();
  const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
  if (start + entry.compressed > bytes.length) throw unreadable();
  const data = bytes.subarray(start, start + entry.compressed);

  const chunks: Uint8Array[] = [];
  let size = 0;
  const take = (chunk: Uint8Array) => {
    count(chunk.length);
    size += chunk.length;
    if (size <= limit) chunks.push(chunk);
  };
  if (entry.method === 0) take(data);
  else {
    const inflate = new Inflate(take);
    let from = 0;
    do {
      const to = Math.min(from + PIECE, data.length);
      try {
        inflate.push(data.subarray(from, to), to === data.length);
      } catch (error) {
        // `take` rejects the whole archive; anything else is damage
        throw error instanceof Error && error.message.startsWith("the zip") ? error : unreadable();
      }
      from = to;
    } while (from < data.length && size <= limit);
  }
  if (size > limit) return undefined;

  const joined = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(joined);
}
