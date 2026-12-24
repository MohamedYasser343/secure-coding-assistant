import { analyze, type ScanResult } from "@sca/engine";
import { parseJson, toJson } from "@sca/report";
import { describe, expect, it } from "vitest";
import { applyLive, applyScan, EMPTY, importBaseline, resolved } from "../src/state/results.ts";

const APP = 'import { Pool } from "pg";\nimport express from "express";\nconst pool = new Pool();\n';
const route = (path: string, body: string) => `express().get("${path}", (req, res) => { ${body} });\n`;
const bad = (name: string) => `pool.query("select * from ${name} where id = " + req.query.id);`;
const good = 'pool.query("select $1", [req.query.id]);';
const scan = (files: Record<string, string>): ScanResult =>
  analyze(Object.entries(files).map(([path, content]) => ({ path, content })));
const one = (body: string) => scan({ "a.ts": APP + route("/a", body) });
const names = (results: ReturnType<typeof applyScan>) => resolved(results).map((f) => f.path.at(-1)!.text);

describe("results", () => {
  it("a fix shows as resolved when typed, after Scan, and after a later unrelated edit", () => {
    let r = applyScan(EMPTY, one(bad("t")));
    expect(resolved(r)).toEqual([]);
    r = applyLive(r, one(good));
    expect(resolved(r)).toHaveLength(1);
    r = applyScan(r, one(good));
    expect(resolved(r)).toHaveLength(1);
    r = applyLive(r, one(`${good} /* later */`));
    expect(resolved(r)).toHaveLength(1);
    r = applyLive(r, one(bad("t")));
    expect(resolved(r)).toEqual([]);
  });

  it("does not call a rewritten sink resolved, even after Scan", () => {
    let r = applyScan(EMPTY, one(bad("t")));
    r = applyLive(r, one(bad("renamed")));
    expect(resolved(r)).toEqual([]);
    r = applyScan(r, one(bad("renamed")));
    expect(resolved(r)).toEqual([]);
    r = applyScan(r, one(good));
    expect(names(r)).toHaveLength(1);
    expect(names(r)[0]).toContain("renamed");
  });

  it("resolves exactly the one of two that was fixed", () => {
    const two = (first: string) => scan({ "a.ts": APP + route("/a", first) + route("/b", bad("b")) });
    const r = applyScan(applyScan(EMPTY, two(bad("a"))), two(good));
    expect(names(r)).toEqual([expect.stringContaining("from a ")]);
    expect(r.current!.findings).toHaveLength(1);
  });

  it("does not resolve what was deleted, no longer parses, or was suppressed", () => {
    const start = applyScan(EMPTY, one(bad("t")));
    expect(resolved(applyScan(start, scan({ "b.ts": "1;" })))).toEqual([]);
    expect(resolved(applyScan(start, one("const = ;")))).toEqual([]);
    const ignored = one(`\n// sca-ignore sql-injection: test data\n${bad("t")}`);
    expect(resolved(applyScan(start, ignored))).toEqual([]);
  });

  it("keeps the findings of a file that stopped parsing, marked stale", () => {
    let r = applyScan(EMPTY, one(bad("t")));
    r = applyLive(r, one("const = ;"));
    expect(r.current!.findings).toHaveLength(1);
    expect([...r.stale]).toEqual(["a.ts"]);
    r = applyLive(r, one(good));
    expect(r.current!.findings).toEqual([]);
    expect(r.stale.size).toBe(0);
  });

  it("applies a focused result to that file only, and marks the others with findings", () => {
    const project = (a: string) =>
      scan({ "a.ts": APP + route("/a", a), "b.ts": APP + route("/b", bad("b")) });
    let r = applyScan(EMPTY, project(bad("a")));
    const focused = { ...one(good), scannedFiles: ["a.ts"] };
    r = applyLive(r, focused, "a.ts");
    expect(r.current!.findings.map((f) => f.file)).toEqual(["b.ts"]);
    expect(r.current!.scannedFiles.sort()).toEqual(["a.ts", "b.ts"]);
    expect([...r.stale]).toEqual(["b.ts"]);
    expect(resolved(r)).toHaveLength(1);
  });

  it("pins an imported baseline, also when imported before any scan", () => {
    let r = importBaseline(EMPTY, parseJson(toJson(one(bad("t")))));
    expect(resolved(r)).toEqual([]);
    r = applyScan(r, one(good));
    r = applyScan(r, one(good));
    expect(resolved(r)).toHaveLength(1);
  });
});

describe("results across files", () => {
  const db = 'const { Pool } = require("pg");\nexports.run = (q) => new Pool().query(q);\n';
  const route = 'require("./db").run("x" + location.hash);\n';
  const both = (content: string) => scan({ "db.js": db, "route.js": content });

  it("does not call a finding resolved while a file of its path does not parse", () => {
    let r = applyScan(EMPTY, both(route));
    r = applyLive(r, both("const = ;"));
    expect(resolved(r)).toEqual([]);
    expect(r.current!.findings).toHaveLength(1);
    expect([...r.stale]).toEqual(["db.js"]);
    r = applyScan(r, both("const = ;"));
    expect(resolved(r)).toEqual([]);
    r = applyScan(r, both("1;"));
    expect(resolved(r)).toHaveLength(1);
  });

  it("forgets that a focused file was scanned once it is skipped", () => {
    let r = applyScan(EMPTY, one(bad("t")));
    const skipped = {
      ...one("1;"),
      findings: [],
      scannedFiles: [],
      skipped: [{ file: "a.ts", reason: "minified file" }],
    };
    r = applyLive(r, skipped, "a.ts");
    expect(resolved(r)).toEqual([]);
    expect(r.current!.scannedFiles).toEqual([]);
  });
});
