import { describe, expect, it } from "vitest";
import { analyze, createParseCache, DEFAULT_LIMITS, type SourceFile } from "../src/index.ts";
import { walkedFor } from "../src/project/importers.ts";
import { createProject } from "../src/project/virtual.ts";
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

describe("focus and scripts", () => {
  const RUN = 'const cp = require("child_process");\nfunction run(c: string) { cp.exec(c); }\n';
  it.each([
    ["a TypeScript file with only require", { "run.ts": RUN, "main.ts": "run(location.hash);\n" }],
    [
      "a script that uses import()",
      { "run.ts": `${RUN}import("./x");\n`, "main.ts": "run(location.hash);\n" },
    ],
    [
      "a script between the sink and its caller",
      {
        "sink.ts": "export const run = (c: string) => eval(c);\n",
        "middle.ts": 'function go(c: string) { require("./sink").run(c); }\n',
        "main.ts": "go(location.hash);\n",
      },
    ],
  ])("is equal to a full scan for %s", (_name, files) => expectSame(project(files)));

  it("does not carry a source from one file into another", () => {
    const files = project({
      "a.js": "const x = process.argv[2];\n",
      "b.js": 'const { exec } = require("child_process");\nconst { argv } = process;\nexec(argv[2]);\n',
    });
    expectSame(files);
    for (const finding of analyze(files).findings)
      expect(finding.path.map((s) => s.file)).not.toContain("a.js");
  });

  it("keeps the source on the branch that did not overwrite it, whatever was read before", () => {
    const code = "if (q) location.hash = 'x';\neval(location.hash);\n";
    expect(analyze(project({ "b.js": code })).findings).toHaveLength(1);
    expectSame(project({ "a.js": "const x = location.hash;\n", "b.js": code }));
  });
});

describe("files walked for a focus", () => {
  const walked = (files: Record<string, string>, focus: string) => {
    const made = createProject(project(files), DEFAULT_LIMITS);
    const source = made.sources.find((s) => s.fileName === `/${focus}`)!;
    return [...walkedFor(made, source)].map((s) => s.fileName.slice(1)).sort();
  };
  const ENTRY = {
    "server.ts": "export const start = (c: string) => eval(c);\n",
    "app.ts": 'async function app() { (await import("./server")).start("1"); }\napp();\n',
    "other.ts": "export const app = 1;\nexport const two = app + 1;\n",
  };

  it("does not become every file because a script is among the importers", () => {
    expect(walked(ENTRY, "server.ts")).toEqual(["app.ts", "server.ts"]);
  });

  it("includes the files that use what such a script declares", () => {
    const files = { ...ENTRY, "boot.ts": "app();\n" };
    expect(walked(files, "server.ts")).toEqual(["app.ts", "boot.ts", "server.ts"]);
  });
});

describe("parse cache", () => {
  it("changes nothing but the time, through edits, deletions and broken files", () => {
    const cache = createParseCache();
    const steps: Record<string, string>[] = [
      CHAIN,
      CHAIN,
      { ...CHAIN, "db.js": "const = ;" },
      { ...CHAIN, "db.js": "exports.run = (q) => q;\n" },
      { "other.ts": CHAIN["other.ts"], "globals.js": CHAIN["globals.js"] },
      CHAIN,
    ];
    for (const files of steps) {
      for (const focus of [undefined, "db.js"]) {
        const options = focus ? { focus } : {};
        const { durationMs: _, ...cached } = analyze(project(files), { ...options, cache });
        const { durationMs: __, ...fresh } = analyze(project(files), options);
        expect(cached).toEqual(fresh);
      }
      expect(cache.size).toBe(Object.keys(files).length);
    }
  });
});

describe("globals a script declares below the top level", () => {
  it.each([
    ["a var inside a block", "if (ready) {\n  var run = (c) => eval(c);\n}\n"],
    ["a var in a loop", "for (var run = (c) => eval(c); ready; ) break;\n"],
  ])("are seen by focus: %s", (_name, script) => {
    expectSame(project({ "a.js": script, "b.js": "run(location.hash);\n" }));
    expectSame(
      project({
        "sink.js": "exports.go = (c) => eval(c);\n",
        "mid.ts": `if (ready) { var run = (c: string) => require("./sink").go(c); }\n`,
        "main.ts": "run(location.hash);\n",
      }),
    );
  });
});
