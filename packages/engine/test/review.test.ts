import { describe, expect, it } from "vitest";
import { analyze } from "../src/index.ts";
import { f } from "./helpers.ts";

const PRELUDE = `
import express from "express";
import { Pool } from "pg";
import fs from "fs";
import https from "https";
import jwt from "jsonwebtoken";
import escapeHtml from "escape-html";
const pool = new Pool();
const app = express();
const ALLOWED = ["a", "b"];
const MAP = { a: 1 };
`;
const code = (body: string) =>
  f("a.ts", `${PRELUDE}\napp.get("/", async (req, res) => {\nconst x = req.query.x;\n${body}\n});`);
const rules = (body: string) => analyze([code(body)]).findings.map((finding) => finding.ruleId);
const scan = (files: Record<string, string>) =>
  analyze(Object.entries(files).map(([path, content]) => f(path, content)));
const SINK_FILE = `import { Pool } from "pg";\nexport const h = (req) => new Pool().query(req.query.a);`;

describe("hostile or unusual input never stops the scan", () => {
  it("survives a circular barrel", () => {
    const result = scan({
      "api.ts": 'export const { useUser } = createApi();\nexport * from "./index";',
      "index.ts": 'export * from "./api";',
      "c.ts": 'import { useUser, other } from "./index";\nuseUser(); other();',
      "bad.ts": SINK_FILE,
    });
    expect(result.findings).toHaveLength(1);
    expect(result.scannedFiles).toContain("c.ts");
  });

  it.each([
    ["a very long concatenation", `export const s = ${Array(6000).fill('"a"').join(" + ")};`],
    ["a very long call chain", `export const s = q${".a()".repeat(4000)};`],
    ["a very long condition", `export const s = ${Array(5000).fill("q").join(" || ")};`],
  ])("survives %s", (_name, content) => {
    expect(scan({ "deep.ts": content, "bad.ts": SINK_FILE }).findings).toHaveLength(1);
  });

  it("reads a marker comment in linear time", () => {
    const started = Date.now();
    scan({ "a.ts": `// sca-ignore xss: a${" ".repeat(100_000)}b\nexport const a = 1;` });
    expect(Date.now() - started).toBeLessThan(3000);
  });
});

describe("CommonJS whole exports", () => {
  const RUN = 'const { Pool } = require("pg");\nconst p = new Pool();\n';
  const app = (body: string) => `const express = require("express");\nconst app = express();\n${body}`;

  it.each([
    [
      "a function",
      {
        "run.js": `${RUN}module.exports = function run(s) { return p.query("s " + s); };`,
        "app.js": app('const run = require("./run");\napp.get("/", (req) => run(req.query.a));'),
      },
    ],
    [
      "a class",
      {
        "svc.js": `${RUN}module.exports = class Svc { find(s) { return p.query("s " + s); } };`,
        "app.js": app('app.get("/", (req) => new (require("./svc"))().find(req.query.a));'),
      },
    ],
    [
      "a handler",
      {
        "h.js": `${RUN}module.exports = (req) => p.query("s " + req.query.a);`,
        "app.js": app('app.get("/", require("./h"));'),
      },
    ],
  ])("follows %s", (_name, files) => {
    const findings = scan(files as Record<string, string>).findings;
    expect(findings.map((x) => x.confidence)).toEqual(["high"]);
  });
});

describe("safe code stays quiet", () => {
  it.each([
    [
      "generated placeholders",
      'const marks = req.body.ids.map((_, i) => "$" + (i + 1)).join(",");\npool.query(`in (${marks})`, req.body.ids);',
    ],
    ["rows of markers", 'pool.query("values " + req.body.rows.map(() => "(?)").join(","));'],
    [
      "a numeric map",
      'pool.query("in " + req.body.ids.map(Number).join() + req.body.ids.map((v) => parseInt(v, 10)).join());',
    ],
    [
      "a filtering predicate",
      'pool.query("cols " + req.body.cols.filter((c) => ALLOWED.includes(c)).join());',
    ],
    ["a pg query object", 'pool.query({ text: "s $1", values: [x] });'],
    ["a mysql query object", 'pool.query({ sql: "s ?", values: [x] });'],
    ["a configured base address", "fetch(`${process.env.API_URL}/users/${x}`);"],
    ["a configured base redirect", 'res.redirect(process.env.APP_URL + "/users/" + x);'],
    ["a configured host", "fetch(`https://${process.env.HOST}/u/${x}`);"],
    ["a request options object", 'https.request({ hostname: "api.test", path: "/u/" + x });'],
    ["a clean property of a mixed object", "const o = { q: x, limit: 10 };\npool.query(`limit ${o.limit}`);"],
    ["a length", "const p = [x];\npool.query(`a = $${p.length} ${req.body.ids.length}`);"],
    ["indexOf", "if (ALLOWED.indexOf(x) === -1) return;\npool.query(x);"],
    ["indexOf with >=", "if (ALLOWED.indexOf(x) >= 0) pool.query(x);"],
    ["match", "if (!x.match(/^[a-z]+$/)) return;\npool.query(x);"],
    ["Object.keys", "if (!Object.keys(MAP).includes(x)) return;\npool.query(x);"],
    ["a number check", 'const n = req.body.n;\nif (typeof n !== "number") return;\npool.query(`l ${n}`);'],
    ["isNaN", "if (isNaN(x)) return;\npool.query(x);"],
    [
      "a switch with a rejecting default",
      'switch (x) { case "a": case "b": break; default: return; }\npool.query(x);',
    ],
    [
      "a fixed origin comparison",
      'const url = new URL(x, "https://a.test");\nif (url.origin !== "https://a.test") return;\nres.redirect(url.href);',
    ],
    [
      "the page's own origin",
      'fetch(window.location.origin + "/api");\nfetch(`${location.protocol}//${location.host}/a`);',
    ],
  ])("%s", (_name, body) => {
    expect(rules(body)).toEqual([]);
  });

  it.each([
    ["an unguarded switch default", 'switch (x) { case "a": break; }\npool.query(x);', "sql-injection"],
    ["a mapped value", "pool.query([x].map((v) => `'${v}'`).join());", "sql-injection"],
    ["a query object's text", "pool.query({ text: x });", "sql-injection"],
    ["a request host", "https.request({ hostname: x });", "ssrf"],
  ])("but still reports %s", (_name, body, rule) => {
    expect(rules(body)).toEqual([rule]);
  });
});

describe("a pattern clears only what it keeps out", () => {
  it.each([
    ["any web address", "if (!/^https?:\\/\\/[\\w\\.\\/-]+$/.test(x)) return;\nfetch(x);", "ssrf"],
    [
      "a path with dots and slashes",
      'if (!/^[\\w\\-\\.\\/]+$/.test(x)) return;\nfs.readFileSync("/srv/" + x);',
      "path-traversal",
    ],
    [
      "quotes in a SQL value",
      "if (!/^[a-zA-Z' -]+$/.test(x)) return;\npool.query(`n = '${x}'`);",
      "sql-injection",
    ],
    [
      "prototype names",
      "if (!/^[a-z_]+$/.test(x)) return;\nstore[x][req.query.y] = 1;",
      "prototype-pollution",
    ],
  ])("%s", (_name, body, rule) => {
    expect(rules(body)).toEqual([rule]);
  });

  it("accepts an address pattern with a fixed host", () => {
    expect(rules("if (!/^https:\\/\\/api\\.test\\/[\\w\\/]+$/.test(x)) return;\nfetch(x);")).toEqual([]);
  });

  it("does not approve a redirect that a backslash gets past", () => {
    expect(rules('if (!x.startsWith("/") || x.startsWith("//")) return;\nres.redirect(x);')).toEqual([
      "open-redirect",
    ]);
  });
});

describe("ordinary Node shapes are followed", () => {
  it("still sees browser globals when some file assigns to window", () => {
    const page =
      'el.innerHTML = new URLSearchParams(window.location.search).get("q");\nlocation.href = location.hash;';
    const result = scan({ "a.js": page, "b.js": "window.appConfig = { a: 1 };" });
    expect(result.findings.map((x) => x.ruleId)).toEqual(["xss", "open-redirect"]);
  });

  it.each([
    ["writes inside a callback", 'let sql = "s "; [x].forEach((n) => { sql += n; });\npool.query(sql);'],
    [
      "pushes inside a callback",
      "const parts = []; [x].forEach((n) => parts.push(n));\npool.query(parts.join());",
    ],
    ["a pg callback client", "pool.connect((err, client) => client.query(x));"],
    [
      "a mysql callback connection",
      'require("mysql").createPool({}).getConnection((err, conn) => conn.query(x));',
    ],
    ["a mysql2 promise pool", 'require("mysql2").createPool({}).promise().query(x);'],
    ["a type assertion", "pool.query(<string>x);"],
  ])("%s", (_name, body) => {
    expect(rules(body)).toEqual(["sql-injection"]);
  });

  it.each([
    [
      "properties attached to an exported object",
      {
        "models.js":
          'const { Sequelize } = require("sequelize");\nconst db = {};\ndb.sequelize = new Sequelize();\nmodule.exports = db;',
        "app.js":
          'const db = require("./models");\nrequire("express")().get("/", (req) => db.sequelize.query(req.query.a));',
      },
    ],
    [
      "a method attached later",
      {
        "user.js":
          'const { Pool } = require("pg");\nconst p = new Pool();\nconst User = {};\nUser.find = (id) => p.query("s " + id);\nmodule.exports = User;',
        "app.js":
          'const User = require("./user");\nrequire("express")().get("/", (req) => User.find(req.query.a));',
      },
    ],
    [
      "a constructor",
      {
        "a.ts": `import { Pool } from "pg";\nclass Job { constructor(id) { new Pool().query("s " + id); } }\nexport const h = (req) => new Job(req.query.a);`,
      },
    ],
    [
      "an inherited method",
      {
        "a.ts": `import { Pool } from "pg";\nclass Base { find(id) { new Pool().query("s " + id); } }\nclass Users extends Base {}\nexport const h = (req) => new Users().find(req.query.a);`,
      },
    ],
  ])("%s", (_name, files) => {
    expect(scan(files as Record<string, string>).findings.map((x) => x.ruleId)).toEqual(["sql-injection"]);
  });

  it("keeps the dangerous value when many escaped ones are mixed with it", () => {
    const names = Array.from({ length: 20 }, (_, i) => `v${i}`);
    const lines = names.map((n) => `const ${n} = escapeHtml(req.query.${n});`).join("\n");
    expect(rules(`${lines}\nconst bio = req.query.bio;\nres.send(${names.join(" + ")} + bio);`)).toEqual([
      "xss",
    ]);
  });

  it("scans a project with many cross imports quickly", () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 400; i++) {
      const imports = Array.from(
        { length: 8 },
        (_, j) => `import { f${(i + j + 1) % 400} } from "./m${(i + j + 1) % 400}";`,
      );
      const calls = Array.from({ length: 40 }, (_, j) => `f${(i + (j % 8) + 1) % 400}(v);`);
      files[`m${i}.ts`] = `${imports.join("\n")}\nexport function f${i}(v) {\n${calls.join("\n")}\n}`;
    }
    const started = Date.now();
    scan(files);
    expect(Date.now() - started).toBeLessThan(8000);
  }, 60_000);
});

describe("secrets and password hashes", () => {
  it.each([["the word secret as a signing key", 'jwt.sign({}, "secret");']])("reports %s", (_name, body) => {
    expect(rules(body)).toEqual(["hardcoded-secret"]);
  });

  it.each([
    ["a storage key name", 'const TOKEN_KEY = "accessToken";'],
    ["a route", 'const forgotPassword = "/forgot-password";'],
    ["a translation", 'const t = { password: "Contraseña" };'],
  ])("ignores %s", (_name, body) => {
    expect(rules(body)).toEqual([]);
  });

  it("treats a plain SHA-256 password hash as weak", () => {
    expect(rules('require("crypto").createHash("sha256").update(req.body.password);')).toEqual([
      "weak-crypto",
    ]);
  });
});

describe("misses introduced or left by the fixes themselves", () => {
  it.each([
    [
      "a spread over defaults",
      'const o = { sort: "id", ...req.query };\npool.query("order by " + o.sort);',
      "sql-injection",
    ],
    [
      "a computed key over defaults",
      'const o = { sort: "id", [req.query.k]: x };\npool.query("order by " + o.sort);',
      "sql-injection",
    ],
    ["a hex escape in a pattern", "if (!/^[a-z\\x27]+$/.test(x)) return;\npool.query(x);", "sql-injection"],
    [
      "a newline escape in a pattern",
      'if (!/^[\\w\\n]+$/.test(x)) return;\nrequire("child_process").exec("ls " + x);',
      "command-injection",
    ],
    [
      "an escaped range endpoint",
      'if (!/^[\\.-9]+$/.test(x)) return;\nfs.readFileSync("/srv/" + x);',
      "path-traversal",
    ],
    [
      "a sequelize query object",
      'const { Sequelize } = require("sequelize");\nnew Sequelize().query({ query: x, values: [] });',
      "sql-injection",
    ],
    ["a named forEach callback", "function run(v) { pool.query(v); }\n[x].forEach(run);", "sql-injection"],
    [
      "a named reduce callback",
      'function add(acc, v) { pool.query(v); return acc; }\n[x].reduce(add, "");',
      "sql-injection",
    ],
  ])("reports %s", (_name, body, rule) => {
    expect(rules(body)).toEqual([rule]);
  });

  it.each([
    ["an escaper passed to map", "res.send(req.query.tags.map(escapeHtml).join());"],
    ["a configured base with a short path", "fetch(`${process.env.API_URL}/${x}`);"],
    [
      "a property written after a spread",
      'const o = { ...req.query, sort: "id" };\npool.query("order by " + o.sort);',
    ],
  ])("stays quiet for %s", (_name, body) => {
    expect(rules(body)).toEqual([]);
  });

  it("still reports a redirect behind an empty base", () => {
    expect(rules("res.redirect(`${process.env.BASE}/${x}`);")).toEqual(["open-redirect"]);
  });
});
