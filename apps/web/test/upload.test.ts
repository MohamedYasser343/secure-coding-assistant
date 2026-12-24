import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { readFiles } from "../src/upload/read.ts";
import { readZip } from "../src/upload/zip.ts";

const zip = (entries: Record<string, string>, level: 0 | 6 = 6) =>
  zipSync(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, strToU8(v)])), { level });
const list = (entries: Record<string, string>) =>
  Object.entries(entries).map(([path, content]) => ({
    path,
    size: content.length,
    text: async () => content,
  }));
const MB = 1024 * 1024;

/** Every "uncompressed size" of the archive, central and local, rewritten to 10. */
function understate(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i + 4 <= bytes.length; i++) {
    const signature = view.getUint32(i, true);
    if (signature === 0x02014b50) view.setUint32(i + 24, 10, true);
    if (signature === 0x04034b50) view.setUint32(i + 22, 10, true);
  }
  return bytes;
}

describe("readZip", () => {
  it("drops the single top folder, but not src", () => {
    expect([...readZip(zip({ "app/a.ts": "1", "app/src/b.ts": "2" })).files.keys()]).toEqual([
      "a.ts",
      "src/b.ts",
    ]);
    expect([...readZip(zip({ "src/a.ts": "1" })).files.keys()]).toEqual(["src/a.ts"]);
    expect([...readZip(zip({ "a.ts": "1", "lib/b.ts": "2" })).files.keys()]).toEqual(["a.ts", "lib/b.ts"]);
  });

  it("reads a project whose own folder is called build", () => {
    const result = readZip(zip({ "build/a.ts": "1", "build/dist/b.js": "2" }));
    expect([...result.files]).toEqual([["a.ts", "1"]]);
    expect(result.skipped).toEqual([{ file: "dist/b.js", reason: "dependency or build output" }]);
  });

  it("never inflates node_modules, and leaves out what is not code or configuration", () => {
    const result = readZip(zip({ "node_modules/x/a.js": "x".repeat(2 * MB), "a.ts": "1", "a.png": "p" }));
    expect([...result.files.keys()]).toEqual(["a.ts"]);
    expect(result.skipped).toEqual([]);
  });

  it("ignores a large data file, however well it compresses", () => {
    const result = readZip(zip({ "seed.json": `[${"0,".repeat(2 * MB)}0]`, "a.ts": "1" }));
    expect([...result.files.keys()]).toEqual(["a.ts"]);
    // a header that lies about it is still caught by the bytes that come out
    expect(() => readZip(understate(zip({ "seed.json": "0".repeat(2 * MB), "b.ts": "1" })))).toThrow("100:1");
  });

  it("writes names the way the engine does", () => {
    expect([...readZip(zip({ "./a.ts": "1", "lib//b.ts": "2" })).files.keys()]).toEqual(["a.ts", "lib/b.ts"]);
  });

  it("skips a name that leaves the project", () => {
    const result = readZip(zip({ "../x.ts": "1", "a.ts": "2" }));
    expect([...result.files.keys()]).toEqual(["a.ts"]);
    expect(result.skipped).toEqual([{ file: "../x.ts", reason: "path leaves the project" }]);
  });

  it("treats a name such as __proto__ as any other", () => {
    expect(readZip(zip({ "__proto__.ts": "1", "a.ts": "2" })).files.get("__proto__.ts")).toBe("1");
  });

  it("rejects an archive over 20 MB", () => {
    expect(() => readZip(new Uint8Array(20 * MB + 1))).toThrow("20 MB");
  });

  it("rejects a bomb, whatever its headers claim", () => {
    const bomb = zip({ "a.ts": "0".repeat(40 * MB) });
    expect(() => readZip(bomb)).toThrow("100:1");
    expect(() => readZip(understate(bomb))).toThrow("100:1");
  });

  it("allows a small, very repetitive project", () => {
    expect(readZip(zip({ "a.ts": "0".repeat(500_000) })).files.size).toBe(1);
  });

  it("reads a stored entry, and an archive written as a stream", () => {
    expect(readZip(zip({ "a.ts": "stored" }, 0)).files.get("a.ts")).toBe("stored");
    const streamed = readZip(readFileSync(new URL("./assets/streamed.zip", import.meta.url)));
    expect([...streamed.files.keys()].sort()).toEqual(["package.json", "src/a.ts"]);
    expect(streamed.files.get("src/a.ts")).toContain("export const streamed");
  });

  it.each([
    ["random bytes", strToU8("not a zip at all, not even close")],
    ["a truncated archive", zip({ "a.ts": "12345" }).slice(0, 30)],
  ])("gives a message for %s", (_name, bytes) => {
    expect(() => readZip(bytes)).toThrow("not a readable zip");
  });
});

describe("readFiles", () => {
  it("drops the chosen folder's name, then filters", async () => {
    const result = await readFiles(
      list({ "build/a.ts": "1", "build/node_modules/x.js": "2", "build/out/b.js": "3", "build/c.md": "4" }),
      true,
    );
    expect([...result.files]).toEqual([["a.ts", "1"]]);
    expect(result.skipped).toEqual([{ file: "out/b.js", reason: "dependency or build output" }]);
  });

  it("keeps the names of loose files", async () => {
    expect([...(await readFiles(list({ "a.ts": "1" }), false)).files.keys()]).toEqual(["a.ts"]);
  });

  it("does not read a huge file, and rejects a folder over the total", async () => {
    const huge = { path: "p/a.ts", size: 9 * MB, text: async () => "" };
    expect((await readFiles([huge], true)).skipped).toEqual([{ file: "a.ts", reason: "too large to read" }]);
    const many = Array.from({ length: 101 }, (_, i) => ({
      path: `p/${i}.ts`,
      size: MB,
      text: async () => "",
    }));
    await expect(readFiles(many, true)).rejects.toThrow("100 MB");
  });
});
