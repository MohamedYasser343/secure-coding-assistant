import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { codeDownload } from "../src/state/download.ts";
import { merge } from "../src/state/project.ts";

const map = (files: Record<string, string>) => new Map(Object.entries(files));
const project = (files: Record<string, string>, skipped: string[] = []) => ({
  files: map(files),
  uploadSkipped: skipped.map((file) => ({ file, reason: "too large to read" })),
});
const upload = (files: Record<string, string>) => ({ files: map(files), skipped: [] });

describe("merge", () => {
  it("keeps the other files and overwrites the same path", () => {
    const next = merge(project({ "a.js": "1", "b.js": "2" }), upload({ "a.js": "3" }));
    expect(next.files).toEqual(map({ "a.js": "3", "b.js": "2" }));
    expect(next.written).toEqual(["a.js"]);
  });

  it("overwrites the only file with that name, wherever it is", () => {
    const next = merge(project({ "src/a.js": "1", "b.js": "2" }), upload({ "a.js": "3" }));
    expect(next.files).toEqual(map({ "src/a.js": "3", "b.js": "2" }));
    expect(next.written).toEqual(["src/a.js"]);
  });

  it("adds at the root when several files have the name, or none", () => {
    const next = merge(project({ "x/a.js": "1", "y/a.js": "2" }), upload({ "a.js": "3", "c.js": "4" }));
    expect([...next.files.keys()]).toEqual(["x/a.js", "y/a.js", "a.js", "c.js"]);
  });

  it("keeps what was skipped of untouched files only", () => {
    const next = merge(project({ "a.js": "1" }, ["big.js", "old.js"]), upload({ "old.js": "2" }));
    expect(next.uploadSkipped.map((s) => s.file)).toEqual(["big.js"]);
  });

  it("refuses an upload with nothing to add", () => {
    expect(() => merge(project({ "a.js": "1" }), upload({}))).toThrow("none of the picked files");
  });
});

describe("codeDownload", () => {
  it("gives one file as itself", () => {
    expect(codeDownload(map({ "src/a.js": "1;" }))).toMatchObject({ name: "a.js", content: "1;" });
  });

  it("gives several files as a zip", () => {
    const { name, content } = codeDownload(map({ "src/a.js": "1;", "b.js": "é" }));
    expect(name).toBe("code.zip");
    const entries = Object.entries(unzipSync(content as Uint8Array)).map(([k, v]) => [k, strFromU8(v)]);
    expect(Object.fromEntries(entries)).toEqual({ "src/a.js": "1;", "b.js": "é" });
  });
});
