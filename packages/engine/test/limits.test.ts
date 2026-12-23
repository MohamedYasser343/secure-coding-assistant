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
