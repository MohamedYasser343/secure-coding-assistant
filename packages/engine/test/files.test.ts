import { describe, expect, it } from "vitest";
import { pathKind } from "../src/project/files.ts";

describe("pathKind", () => {
  it.each([
    ["src/a.ts", "read"],
    ["a.mjs", "read"],
    ["jsconfig.json", "read"],
    ["config/base.json", "read"],
    ["dist/a.js", "generated"],
    ["a/.next/b.js", "generated"],
    ["node_modules/x/a.js", "ignore"],
    [".git/config.json", "ignore"],
    ["README.md", "ignore"],
    ["build.ts", "read"],
  ])("%s is %s", (path, kind) => expect(pathKind(path)).toBe(kind));
});
