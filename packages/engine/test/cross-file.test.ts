import { describe, expect, it } from "vitest";
import { analyze } from "../src/index.ts";
import { f } from "./helpers.ts";

const route = (imports: string, body: string) =>
  f(
    "app.ts",
    `import express from "express";\n${imports}\nconst app = express();\napp.get("/", (req, res) => {\nlet x = req.query.x;\n${body}\n});`,
  );
const DB = f(
  "db.ts",
  `import { Pool } from "pg";\nconst pool = new Pool();\nexport const run = (sql) => pool.query(sql);`,
);
const RUN = 'import { run } from "./db";';
const scan = (...files: ReturnType<typeof f>[]) => analyze(files).findings;

describe("flows across functions and files", () => {
  it("reports at the sink with a path through every file", () => {
    const service = f(
      "service.ts",
      'import { run } from "./db";\nexport function find(id) { return run("select " + id); }',
    );
    const [finding, ...rest] = scan(route('import { find } from "./service";', "find(x);"), service, DB);
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ file: "db.ts", line: 3, confidence: "high", ruleId: "sql-injection" });
    expect([...new Set(finding!.path.map((step) => step.file))]).toEqual(["app.ts", "service.ts", "db.ts"]);
  });

  it("works in CommonJS JavaScript", () => {
    const app = f(
      "app.js",
      'const express = require("express");\nconst { find } = require("./s");\nexpress().get("/", (req) => find(req.query.id));',
    );
    const service = f(
      "s.js",
      'const { Pool } = require("pg");\nconst pool = new Pool();\nfunction find(id) { pool.query("x" + id); }\nmodule.exports = { find };',
    );
    expect(scan(app, service)).toHaveLength(1);
  });

  it("follows methods on instances and values that are returned", () => {
    const repo = f(
      "repo.ts",
      'import { Pool } from "pg";\nclass Repo {\n  pool = new Pool();\n  byId(id) { return this.pool.query("x" + id); }\n}\nexport default new Repo();\nexport const wrap = (value) => `(${value})`;',
    );
    expect(scan(route('import repo from "./repo";', "repo.byId(x);"), repo)).toHaveLength(1);
    const wrapped = route('import { run } from "./db";\nimport { wrap } from "./repo";', "run(wrap(x));");
    expect(scan(wrapped, repo, DB)[0]!.confidence).toBe("high");
  });

  it("drops taint that a helper does not return", () => {
    const helpers = f("h.ts", 'export const label = (value) => { console.log(value); return "fixed"; };');
    expect(scan(route(`${RUN}\nimport { label } from "./h";`, "run(label(x));"), helpers, DB)).toEqual([]);
  });

  const HELPERS = f(
    "h.ts",
    [
      'const ALLOWED = ["a"];',
      "export const isAllowed = (value) => ALLOWED.includes(value);",
      "export function isListed(value) { if (!ALLOWED.includes(value)) return false; return true; }",
      'export function assertAllowed(value) { if (!ALLOWED.includes(value)) throw new Error("no"); }',
      "export function looks(value) { if (!ALLOWED.includes(value)) console.log(value); return true; }",
      'export function replaces(value) { value = "x"; return true; }',
    ].join("\n"),
  );
  const guarded = (body: string) =>
    scan(
      route(
        `${RUN}\nimport { isAllowed, isListed, assertAllowed, looks, replaces } from "./h";`,
        `${body}\nrun(x);`,
      ),
      HELPERS,
      DB,
    );

  it.each([
    ["a boolean helper", "if (!isAllowed(x)) return;"],
    ["a helper with early returns", "if (!isListed(x)) return;"],
    ["an asserting helper", "assertAllowed(x);"],
  ])("accepts %s as a guard", (_name, body) => {
    expect(guarded(body)).toEqual([]);
  });

  it.each([
    ["only logs", "if (!looks(x)) return;"],
    ["reassigns its own parameter", "if (!replaces(x)) return;"],
    ["is called without acting on the answer", "isAllowed(x);"],
  ])("does not accept a helper that %s", (_name, body) => {
    expect(guarded(body)).toHaveLength(1);
  });

  it("terminates on mutual recursion across files and still finds the sink", () => {
    const a = f(
      "a.ts",
      'import { b } from "./b";\nimport { run } from "./db";\nexport function a(v, n) { if (n) b(v, n - 1); else run(v); }',
    );
    const b = f("b.ts", 'import { a } from "./a";\nexport function b(v, n) { a(v, n); }');
    expect(scan(route('import { b } from "./b";', "b(x, 3);"), a, b, DB)).toHaveLength(1);
    const own = f("r.ts", 'import { run } from "./db";\nexport function down(v) { down(v); run(v); }');
    expect(scan(route('import { down } from "./r";', "down(x);"), own, DB)).toHaveLength(1);
  });

  it("stays usable on a densely recursive module", () => {
    const names = Array.from({ length: 12 }, (_, i) => `f${i}`);
    const code = names.map(
      (n) => `export function ${n}(v) { ${names.map((m) => `${m}(v);`).join(" ")} run(v); }`,
    );
    const dense = f("dense.ts", `import { run } from "./db";\n${code.join("\n")}`);
    expect(scan(route('import { f0 } from "./dense";', "f0(x);"), dense, DB).length).toBeGreaterThan(0);
  }, 10_000);

  it("lowers confidence past the call depth limit", () => {
    const chain = Array.from(
      { length: 8 },
      (_, i) => `export function f${i}(v) { ${i === 7 ? "run(v)" : `f${i + 1}(v)`}; }`,
    );
    const deep = f("deep.ts", `import { run } from "./db";\n${chain.join("\n")}`);
    const findings = scan(route('import { f0 } from "./deep";', "f0(x);"), deep, DB);
    expect(findings.map((finding) => finding.confidence)).toEqual(["low"]);
  });

  it("does not treat the result of a query as the input that built it", () => {
    const code = 'const result = await db.query("select $1", [x]);\nres.send(result.rows[0].name);';
    const app = f(
      "app.ts",
      `import express from "express";\nimport { Pool } from "pg";\nconst db = new Pool();\nexpress().get("/", async (req, res) => {\nconst x = req.query.x;\n${code}\n});`,
    );
    expect(scan(app)).toEqual([]);
  });
});
