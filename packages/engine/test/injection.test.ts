import { describe, expect, it } from "vitest";
import { analyze } from "../src/index.ts";
import { f } from "./helpers.ts";

const PRELUDE = `
import cp from "child_process";
import { exec, spawn } from "child_process";
import { promisify } from "util";
import vm from "vm";
import knexFactory from "knex";
import mysql from "mysql";
const knex = knexFactory({});
`;
const rules = (body: string) =>
  analyze([
    f("a.js", `${PRELUDE}\nexport function h(req) {\nconst x = req.query.x;\n${body}\n}`),
  ]).findings.map((finding) => finding.ruleId);

describe("injection sinks", () => {
  it.each([
    ["execSync", "cp.execSync(x);", "command-injection"],
    ["promisified exec", "promisify(exec)(x);", "command-injection"],
    ["spawn with a shell", 'spawn("ls", [x], { shell: true });', "command-injection"],
    ["new Function", 'new Function("a", x);', "code-injection"],
    ["vm", "vm.runInNewContext(x);", "code-injection"],
    ["string timer", "setTimeout(x, 10);", "code-injection"],
    ["window.eval", "window.eval(x);", "code-injection"],
    ["knex raw", "knex.raw(`select ${x}`);", "sql-injection"],
    ["mysql connection", "mysql.createConnection({}).query(`select ${x}`);", "sql-injection"],
  ])("reports %s", (_name, body, rule) => {
    expect(rules(body)).toEqual([rule]);
  });

  it.each([
    ["spawn without a shell", 'spawn("ls", [x]);'],
    ["a shell turned off", 'spawn("ls", [x], { shell: false });'],
    ["a function timer", "setTimeout(() => run(x), 10);"],
    ["a bound timer", "setTimeout(run.bind(null, x), 10);"],
    ["knex bindings", 'knex.raw("select ?", [x]);'],
  ])("ignores %s", (_name, body) => {
    expect(rules(body)).toEqual([]);
  });

  it("ignores a local function named eval", () => {
    expect(
      analyze([f("a.js", "function eval() {}\nexport const h = (req) => eval(req.query.x);")]).findings,
    ).toEqual([]);
  });
});
