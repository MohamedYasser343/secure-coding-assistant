import { describe, expect, it } from "vitest";
import { analyze } from "../src/index.ts";
import { f } from "./helpers.ts";

const PRELUDE = `
import express from "express";
import { Pool } from "pg";
import fs from "fs";
import { spawn, execFile } from "child_process";
const pool = new Pool();
const app = express();
`;
const rules = (body: string) =>
  analyze([
    f("a.ts", `${PRELUDE}\napp.get("/", async (req, res) => {\nconst x = req.query.x;\n${body}\n});`),
  ]).findings.map((finding) => finding.ruleId);
const scan = (files: Record<string, string>) =>
  analyze(Object.entries(files).map(([path, content]) => f(path, content)));

describe("leaving a block early", () => {
  it.each([
    [
      "continue inside a switch in a loop",
      'let q = "";\nfor (const n of [1]) { switch (n) { case 1: q = x; continue; }\nq = ""; }\npool.query(q);',
    ],
    [
      "a labelled break",
      'let q = "";\nouter: for (;;) { for (;;) { q = x; break outer; }\nq = ""; }\npool.query(q);',
    ],
    ["a labelled block", 'let q = "";\ndone: { q = x; break done; }\npool.query(q);'],
    [
      "a return inside try",
      'let q = "";\ntry { q = x; return res.json(run()); } catch (e) { pool.query(q); }',
    ],
    [
      "a failure between two assignments",
      'let q = "";\ntry { q = x; run(); q = ""; } catch (e) { pool.query(q); }',
    ],
  ])("keeps the value: %s", (_name, body) => {
    expect(rules(body)).toEqual(["sql-injection"]);
  });

  it("stays quiet when try and catch both clean the value", () => {
    expect(rules('let q = x;\ntry { q = "a"; run(); } catch (e) { q = "b"; }\npool.query(q);')).toEqual([]);
  });
});

describe("tsconfig aliases", () => {
  const DB = 'import { Pool } from "pg";\nexport const db = new Pool();';
  const app = 'import { db } from "@lib/db";\nexport const h = (req) => db.query("s " + req.query.a);';
  const paths = (baseUrl: string) =>
    JSON.stringify({ compilerOptions: { baseUrl, paths: { "@lib/*": ["lib/*"] } } });

  it("follows extends", () => {
    const result = scan({
      "tsconfig.json": '{ "extends": "./config/base" }',
      "config/base.json": paths(".."),
      "lib/db.ts": DB,
      "app.ts": app,
    });
    expect(result.findings.map((x) => x.ruleId)).toEqual(["sql-injection"]);
  });

  it("uses the config nearest to each file", () => {
    const result = scan({
      "tsconfig.json": "{}",
      "packages/api/tsconfig.json": paths("."),
      "packages/api/lib/db.ts": DB,
      "packages/api/app.ts": app,
      "packages/web/tsconfig.json": paths("."),
      "packages/web/lib/db.ts": "export const db = { query: (s: string) => s };",
      "packages/web/app.ts": app,
    });
    expect(result.findings.map((x) => x.file)).toEqual(["packages/api/app.ts"]);
  });

  it("survives a config that extends itself", () => {
    expect(
      scan({ "tsconfig.json": '{ "extends": "./tsconfig" }', "a.ts": "export const a = 1;" }).skipped,
    ).toEqual([]);
  });
});

describe("allowlists that can be changed", () => {
  it.each([
    [
      "a list that input is pushed into",
      'const ok = ["a"];\nok.push(req.query.y);\nif (!ok.includes(x)) return;',
    ],
    [
      "a set that input is added to",
      'const ok = new Set(["a"]);\nok.add(req.query.y);\nif (!ok.has(x)) return;',
    ],
    [
      "a map that gets a new key",
      "const ok = { a: 1 };\nok[req.query.y] = 1;\nif (!Object.hasOwn(ok, x)) return;",
    ],
  ])("does not trust %s", (_name, check) => {
    expect(rules(`${check}\npool.query(x);`)).toEqual(["sql-injection"]);
  });

  it("still trusts a list that only gets written-out values", () => {
    expect(rules('const ok = ["a"];\nok.push("b");\nif (!ok.includes(x)) return;\npool.query(x);')).toEqual(
      [],
    );
  });
});
