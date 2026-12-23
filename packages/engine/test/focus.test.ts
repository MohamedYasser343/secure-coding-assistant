import { describe, expect, it } from "vitest";
import { analyze, type SourceFile } from "../src/index.ts";
import { loadFixtures } from "./fixtures.ts";

const CODE = /\.[cm]?[jt]sx?$/;

/** What a full scan says about `file`, without the time it took. */
function partOfFull(files: SourceFile[], file: string) {
  const full = analyze(files);
  return {
    findings: full.findings.filter((f) => f.file === file),
    suppressed: full.suppressed.filter((f) => f.file === file),
    scannedFiles: full.scannedFiles.filter((f) => f === file),
  };
}

function expectSame(files: SourceFile[]) {
  for (const { path } of files.filter((f) => CODE.test(f.path))) {
    const { findings, suppressed, scannedFiles } = analyze(files, { focus: path });
    expect({ findings, suppressed, scannedFiles }, path).toEqual(partOfFull(files, path));
  }
}

const project = (files: Record<string, string>) =>
  Object.entries(files).map(([path, content]) => ({ path, content }));

const CHAIN = {
  "db.js": 'const { Pool } = require("pg");\nconst pool = new Pool();\nexports.run = (q) => pool.query(q);\n',
  "service.ts": 'const db = require("./db");\nexport const find = (id: string) => db.run("select " + id);\n',
  "index.ts": 'export * from "./service";\n',
  "route.ts": [
    'import express from "express";',
    'import { find } from "./index";',
    'express().get("/a", (req, res) => find(req.query.id as string));',
  ].join("\n"),
  "lazy.ts": 'export const load = async () => (await import("./evaluate")).go(location.hash);\n',
  "evaluate.ts": "export const go = (code: string) => eval(code);\n",
  "globals.js": "function sink(value) { eval(value); }\n",
  "caller.js": "sink(location.hash);\n",
  "other.ts": "export const nothing = 1;\n",
};

describe("focus", () => {
  it("equals the full scan's part for every fixture file", () => {
    for (const fixture of loadFixtures()) {
      expectSame(fixture.vulnerable);
      expectSame(fixture.fixed);
    }
  });

  it("finds what starts in a file that imports the focus, however indirectly", () => {
    const files = project(CHAIN);
    expect(analyze(files, { focus: "db.js" }).findings.map((f) => f.ruleId)).toEqual(["sql-injection"]);
    // the engine does not follow `(await import(x)).f()`, in either mode; the two files are for equality only
    expect(analyze(files, { focus: "globals.js" }).findings).toHaveLength(1);
    expectSame(files);
  });

  it("stays equal while a file others import is edited", () => {
    for (const db of [
      "exports.run = (q) => q;\n",
      "const = ;",
      '// sca-ignore sql-injection: test\nconst { Pool } = require("pg");\n',
      'const { Pool } = require("pg");\nexports.run = (q) => {\n  // sca-ignore sql-injection: test\n  new Pool().query(q);\n};\n',
      CHAIN["db.js"],
    ])
      expectSame(project({ ...CHAIN, "db.js": db }));
  });

  it("masks a secret of a file the focus only imports", () => {
    const secret = "AKIAIOSFODNN7EXAMPLE";
    const files = project({
      "keys.ts": `export const KEY = "${secret}";\n`,
      "app.ts": `import { KEY } from "./keys";\neval(location.hash + KEY + "${secret}");\n`,
    });
    const result = analyze(files, { focus: "app.ts" });
    expect(result.findings.length).toBeGreaterThan(0);
    expect(JSON.stringify(result)).not.toContain(secret);
  });
});
