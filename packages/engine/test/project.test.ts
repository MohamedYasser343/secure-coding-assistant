import type ts from "typescript";
import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS } from "../src/config.ts";
import { analyze } from "../src/index.ts";
import { createProject } from "../src/project/virtual.ts";
import { f } from "./helpers.ts";

describe("virtual project", () => {
  it("skips dependencies, build output, minified, oversized, binary and unparsable files", () => {
    const r = analyze([
      f("node_modules/x.js", "1"),
      f("dist/a.js", "1"),
      f("a.min.js", "1"),
      f("big.ts", "x".repeat(1_048_577)),
      f("bin.js", "a\0b"),
      f("bad.ts", "const = ;"),
      f("ok.ts", "export const a = 1"),
    ]);
    expect(r.scannedFiles).toEqual(["ok.ts"]);
    expect(r.skipped.map((s) => s.file).sort()).toEqual([
      "a.min.js",
      "bad.ts",
      "big.ts",
      "bin.js",
      "dist/a.js",
      "node_modules/x.js",
    ]);
    expect(r.skipped.every((s) => s.reason.length > 0)).toBe(true);
  });

  it("lists files over the file-count limit as skipped", () => {
    const r = analyze([f("a.ts", "1"), f("b.ts", "1")], { limits: { maxFiles: 1 } });
    expect(r.scannedFiles).toEqual(["a.ts"]);
    expect(r.skipped).toEqual([{ file: "b.ts", reason: "file limit of 1 reached" }]);
  });

  it("honours the language selection", () => {
    const r = analyze([f("a.js", "1"), f("b.ts", "1")], { language: "javascript" });
    expect(r.scannedFiles).toEqual(["a.js"]);
    expect(r.skipped.map((s) => s.file)).toEqual(["b.ts"]);
  });

  it("ignores files that are not JavaScript or TypeScript", () => {
    const r = analyze([f("readme.md", "# x"), f("package.json", "{}"), f("a.ts", "1")]);
    expect(r.scannedFiles).toEqual(["a.ts"]);
    expect(r.skipped).toEqual([]);
  });

  it.each([
    ["with baseUrl", '{"compilerOptions":{"baseUrl":".","paths":{"@/*":["src/*"]}}}'],
    ["without baseUrl, with comments", '{ // c\n "compilerOptions":{"paths":{"@/*":["./src/*"]}}}'],
  ])("resolves tsconfig path aliases %s", (_name, tsconfig) => {
    const { program, checker } = createProject(
      [
        f("tsconfig.json", tsconfig),
        f("src/db.ts", "export const db = 1"),
        f("src/a.ts", 'import { db } from "@/db"; db;'),
      ],
      DEFAULT_LIMITS,
    );
    const use = (program.getSourceFile("/src/a.ts")!.statements[1] as ts.ExpressionStatement).expression;
    const symbol = checker.getAliasedSymbol(checker.getSymbolAtLocation(use)!);
    expect(symbol.declarations![0]!.getSourceFile().fileName).toBe("/src/db.ts");
  });
});

describe("hostile configuration", () => {
  it.each([
    ["paths that is a string", '{"compilerOptions":{"paths":"x"}}'],
    ["a path that is not a list", '{"compilerOptions":{"paths":{"@/*":7}}}'],
    ["absurd nesting", `{"a":${"[".repeat(100_000)}`],
  ])("survives %s", (_name, config) => {
    const result = analyze([
      { path: "tsconfig.json", content: config },
      { path: "a.ts", content: 'import "@/b";\neval(location.hash);\n' },
    ]);
    expect(result.findings).toHaveLength(1);
  });
});
