import { describe, expect, it } from "vitest";
import { analyze } from "../src/index.ts";
import { f } from "./helpers.ts";

const PRELUDE = `
import express from "express";
import { exec, spawn, spawnSync, execFile, execFileSync, fork } from "child_process";
import fs from "fs";
import path from "path";
const app = express();
const R = "/srv/files";
`;

const scan = (body: string, prelude = "") =>
  analyze([f("a.ts", `${PRELUDE}${prelude}\napp.get("/", async (req, res) => {\n${body}\n});\n`)]).findings;
/** The confidences of what is reported, or nothing. */
const found = (body: string, prelude = "") => scan(body, prelude).map((finding) => finding.confidence);

const reported = (cases: [name: string, body: string, prelude?: string][]) =>
  it.each(cases)("reports %s", (_name, body, prelude) => {
    expect(found(body, prelude).filter((confidence) => confidence !== "low")).not.toEqual([]);
  });
const quiet = (cases: [name: string, body: string, prelude?: string][]) =>
  it.each(cases)("stays quiet on %s", (_name, body, prelude) => {
    expect(found(body, prelude)).toEqual([]);
  });

describe("a path prefix that is only a root", () => {
  const read = (prefix: string) =>
    `const p = path.resolve(req.query.f);\nif (!p.startsWith(${prefix})) return;\nfs.readFileSync(p);`;
  reported([
    ["a slash", read('"/"')],
    ["the separator", read("path.sep")],
    ["a drive", read('"C:\\\\"')],
    ["a constant holding a slash", read("ROOT"), 'const ROOT = "/";'],
    ["a root built from parts", read('"" + path.sep')],
  ]);
  quiet([
    ["a directory", read('"/srv/files/"')],
    ["a directory and the separator", read("R + path.sep")],
    ["an unknown directory and the separator", read("process.cwd() + path.sep")],
  ]);
});

describe("a guard variable that is written again", () => {
  const allowed = (setup: string) => `${setup}\nif (!L.includes(req.query.x)) return;\nexec(req.query.x);`;
  const equals = (setup: string) => `${setup}\nif (req.query.x !== S) return;\nexec(req.query.x);`;
  const matches = (setup: string) => `${setup}\nif (!P.test(req.query.x)) return;\nexec(req.query.x);`;
  const prefixed = (setup: string) => `${setup}\nif (p.startsWith(R + path.sep)) fs.readFileSync(p);`;
  reported([
    ["a reassigned list", allowed('let L = ["a"];\nL = req.query.l;')],
    ["a list reassigned through an alias", allowed('let M = ["a"];\nM = req.query.l;\nconst L = M;')],
    ["a list reassigned by destructuring", allowed('let L = ["a"];\n({ l: L } = req.query);')],
    ["a list reassigned by a loop", allowed('let L = ["a"];\nfor (L of req.query.l) {}')],
    [
      "a module list reassigned by a function",
      allowed(""),
      'let L = ["a"];\nexport const set = (v) => { L = v; };',
    ],
    ["a var declared twice", allowed('var L = ["a"];\nvar L = req.query.l;')],
    ["a reassigned string", equals('let S = "a";\nS = req.query.s;')],
    ["an extended string", equals('let S = "a";\nS += req.query.s;')],
    ["a reassigned regex", matches("let P = /^[a-z]+$/;\nP = new RegExp(req.query.p);")],
    ["a reassigned path", prefixed('let p = path.resolve(R, "a");\np = req.query.f;')],
    [
      "a reassigned URL",
      'let u = new URL("https://a.example");\nu = req.query.u;\nif (u.host !== "a.example") return;\nres.redirect(u);',
    ],
  ]);
  quiet([
    ["a let list", allowed('let L = ["a"];')],
    ["a var string", equals('var S = "a";')],
    ["a let regex", matches("let P = /^[a-z]+$/;")],
    ["a let path", prefixed("let p = path.resolve(R, req.query.f);")],
  ]);
});

describe("an async guard", () => {
  const ASKS = 'async function ok(x) { return x === "a"; }';
  const ASSERTS = 'async function ok(x) { if (x !== "a") throw 1; }';
  const RUN = "exec(req.query.x);";
  reported([
    ["a test that is not awaited", `if (!ok(req.query.x)) return;\n${RUN}`, ASKS],
    ["an assertion that is not awaited", `ok(req.query.x);\n${RUN}`, ASSERTS],
    ["a predicate for filter", "exec([req.query.x].filter(ok)[0]);", ASKS],
    ["an inline predicate for filter", 'exec([req.query.x].filter(async (v) => v === "a")[0]);'],
  ]);
  quiet([
    ["an awaited test", `if (!(await ok(req.query.x))) return;\n${RUN}`, ASKS],
    ["an awaited assertion", `await (ok(req.query.x));\n${RUN}`, ASSERTS],
    [
      "a test returned by an async wrapper",
      `if (!(await both(req.query.x))) return;\n${RUN}`,
      `${ASKS}\nasync function both(x) { return ok(x); }`,
    ],
  ]);
});
