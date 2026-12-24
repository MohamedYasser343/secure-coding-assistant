import { describe, expect, it } from "vitest";
import { readDropped } from "../src/upload/drop.ts";

const file = (name: string, content = name) =>
  ({
    name,
    isFile: true,
    isDirectory: false,
    file: (done: (f: File) => void) => done(new File([content], name)),
  }) as unknown as FileSystemEntry;

/** Hands its children out two at a time, as browsers do with batches of 100. */
const folder = (name: string, children: FileSystemEntry[]) =>
  ({
    name,
    isFile: false,
    isDirectory: true,
    createReader() {
      let at = 0;
      return {
        readEntries(done: (e: FileSystemEntry[]) => void) {
          done(children.slice(at, at + 2));
          at += 2;
        },
      };
    },
  }) as unknown as FileSystemEntry;

const unzip = async () => ({ files: new Map([["z.js", "z"]]), skipped: [] });
const paths = async (entries: FileSystemEntry[]) => [
  ...(await readDropped({ entries, loose: [] }, unzip)).files.keys(),
];
const never = {
  name: "node_modules",
  isFile: false,
  isDirectory: true,
  createReader() {
    throw new Error("descended");
  },
} as unknown as FileSystemEntry;

describe("readDropped", () => {
  it("reads every batch of a folder, without its own name", async () => {
    const dropped = folder("app", [
      file("a.js"),
      file("b.js"),
      folder("src", [file("c.js")]),
      file("d.js"),
      file("e.js"),
    ]);
    expect(await paths([dropped])).toEqual(["a.js", "b.js", "src/c.js", "d.js", "e.js"]);
  });

  it("does not descend into node_modules or .git, and says so", async () => {
    const dropped = folder("app", [never, folder(".git", [file("x.js")]), file("a.js")]);
    const upload = await readDropped({ entries: [dropped], loose: [] }, unzip);
    expect([...upload.files.keys()]).toEqual(["a.js"]);
    expect(upload.skipped).toEqual([{ file: "node_modules", reason: "dependency or build output" }]);
  });

  it("keeps folder names when more than one thing is dropped", async () => {
    expect(await paths([folder("app", [file("a.js")]), file("b.js")])).toEqual(["app/a.js", "b.js"]);
  });

  it("opens a single zip", async () => {
    expect(await paths([file("p.zip")])).toEqual(["z.js"]);
    expect([
      ...(await readDropped({ entries: [], loose: [new File(["1"], "q.js")] }, unzip)).files.keys(),
    ]).toEqual(["q.js"]);
  });
});
