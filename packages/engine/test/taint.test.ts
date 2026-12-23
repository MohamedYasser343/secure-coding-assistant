import { describe, expect, it } from "vitest";
import { analyze } from "../src/index.ts";
import { f, handler } from "./helpers.ts";

const scan = (body: string, prelude = "") => analyze([handler(body, prelude)]).findings;

describe("taint core", () => {
  it("reports SQL injection with severity, CWE, location and path", () => {
    const [finding, ...rest] = scan(
      "const email = req.body.email;\nawait pool.query(`SELECT * FROM users WHERE e='${email}'`);",
    );
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      ruleId: "sql-injection",
      severity: "critical",
      cwe: 89,
      owasp: "A05:2025 Injection",
      confidence: "high",
      file: "app.ts",
      line: 9,
    });
    expect(finding!.path[0]!.text).toContain("req.body.email");
    expect(finding!.path.at(-1)!.line).toBe(9);
    expect(finding!.explain.fix.length).toBeGreaterThan(0);
  });

  it("forgets a value when the variable is reassigned to a constant", () => {
    expect(scan('let q = req.query.a; q = "x"; pool.query(q);')).toEqual([]);
  });

  it("lowers confidence when the value passes an unknown call", () => {
    expect(scan("pool.query(mystery(req.query.a));")[0]!.confidence).toBe("low");
  });

  it("keeps confidence through known string operations", () => {
    expect(scan('pool.query("a" + String(req.query.a).trim());')[0]!.confidence).toBe("high");
  });

  it("joins branches, so taint from one side reaches a later sink", () => {
    expect(scan('let q = "1"; if (req.query.f) { q = req.query.a; } pool.query(q);')).toHaveLength(1);
  });

  it("does not join a branch that leaves the function", () => {
    expect(scan('let q = "1"; if (req.query.f) { q = req.query.a; return; } pool.query(q);')).toEqual([]);
  });

  it("carries taint around loops and through destructuring, arrays and callbacks", () => {
    expect(scan('let q = "", p = ""; for (;;) { q = p; p = req.query.a; pool.query(q); }')).toHaveLength(1);
    expect(scan("const { id } = req.params; pool.query(`x ${id}`);")).toHaveLength(1);
    expect(scan("const list = []; list.push(req.query.a); pool.query(list.join());")).toHaveLength(1);
    expect(scan("[req.query.a].forEach((item) => pool.query(item));")).toHaveLength(1);
  });

  it("only treats the dangerous argument as a sink", () => {
    expect(scan('pool.query("SELECT $1", [req.query.a]);')).toEqual([]);
  });

  it("is medium confidence when only the parameter name says it is a request", () => {
    const code = `import { Pool } from "pg";\nexport function find(req) { new Pool().query(req.query.id); }`;
    expect(analyze([f("a.js", code)]).findings[0]!.confidence).toBe("medium");
  });

  it("recognises typed Request handlers, named handlers and local database modules", () => {
    const typed = `import type { Request } from "express";\nimport { Pool } from "pg";\nexport function find(r: Request) { new Pool().query(r.body.q); }`;
    expect(analyze([f("a.ts", typed)]).findings[0]!.confidence).toBe("high");

    const named = `const express = require("express");\nconst db = require("./db");\nfunction show(q) { db.pool.query(q.query.id); }\nexpress.Router().get("/", show);`;
    const db = `const { Pool } = require("pg");\nmodule.exports = { pool: new Pool() };`;
    expect(analyze([f("a.js", named), f("db.js", db)]).findings[0]!.confidence).toBe("high");
  });

  it("treats browser and process values as sources only when not shadowed", () => {
    const use = (value: string, prelude = "") =>
      analyze([f("a.ts", `import { Pool } from "pg";\n${prelude}\nnew Pool().query(${value});`)]).findings;
    expect(use("location.search")).toHaveLength(1);
    expect(use("window.location.hash")).toHaveLength(1);
    expect(use("process.argv[2]")).toHaveLength(1);
    expect(use("location.search", 'const location = { search: "" };')).toEqual([]);
  });

  it("gives identical sinks different fingerprints that survive line shifts", () => {
    const body = "pool.query(req.query.a);\npool.query(req.query.a);";
    const first = scan(body).map((finding) => finding.fingerprint);
    expect(new Set(first).size).toBe(2);
    expect(scan(`\n\n${body}`).map((finding) => finding.fingerprint)).toEqual(first);
  });
});
