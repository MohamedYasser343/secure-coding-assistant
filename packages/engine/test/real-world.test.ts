import { describe, expect, it } from "vitest";
import { analyze } from "../src/index.ts";
import { f } from "./helpers.ts";

const scan = (files: Record<string, string>) =>
  analyze(Object.entries(files).map(([path, content]) => f(path, content)));
const ids = (files: Record<string, string>) => scan(files).findings.map((finding) => finding.ruleId);

/** Found by scanning OWASP Juice Shop: its login and search injections were missed. */
describe("export lists", () => {
  const DB =
    'import { Sequelize } from "sequelize";\nlet sequelize = create();\nfunction create() { return new Sequelize("d"); }\n';
  const app = (load: string, use: string) =>
    `import express from "express";\n${load}\nexpress().get("/", (req, res) => { ${use}.query("s " + req.query.a); });`;

  it.each([
    ["a named export", "export { sequelize };", 'import * as models from "./db";', "models.sequelize"],
    ["a renamed export", "export { sequelize as database };", 'import { database } from "./db";', "database"],
    ["a default export in a list", "export { sequelize as default };", 'import db from "./db";', "db"],
  ])("follows %s", (_name, exported, load, use) => {
    expect(ids({ "db.ts": DB + exported, "app.ts": app(load, use) })).toEqual(["sql-injection"]);
  });
});

describe("message events", () => {
  it.each([
    ["window.onmessage", "window.onmessage = (event) => { document.body.innerHTML = event.data; };"],
    ["self.onmessage", "self.onmessage = function (event) { eval(event.data); };"],
    ["onmessage", "onmessage = (event) => { eval(event.data); };"],
  ])("treats the data of %s as input", (_name, code) => {
    expect(scan({ "a.js": code }).findings).toHaveLength(1);
  });
});

/** Both keys of `target[a][b]` must come from input, also when they arrive through parameters. */
describe("prototype pollution across functions", () => {
  const app = (helpers: string, call: string) =>
    `import express from "express";\nconst store = {};\n${helpers}\nexpress().get("/", (req, res) => { ${call}; });`;
  const PUT = "function put(a, b) { store[a][b] = 1; }\nfunction wrap(c, d) { put(c, d); }";

  it.each([
    ["a fixed second key", PUT, 'put(req.query.x, "fixed")'],
    ["a fixed second key through a wrapper", PUT, 'wrap(req.query.x, "fixed")'],
  ])("stays quiet for %s", (_name, helpers, call) => {
    expect(ids({ "a.js": app(helpers, call) })).toEqual([]);
  });

  it.each([
    ["both keys from input", PUT, "put(req.query.x, req.query.y)"],
    ["both keys through a wrapper", PUT, "wrap(req.query.x, req.query.y)"],
    [
      "a second key the helper reads itself",
      "function put(a, req) { store[a][req.query.y] = 1; }",
      "put(req.query.x, req)",
    ],
  ])("reports %s", (_name, helpers, call) => {
    expect(ids({ "a.js": app(helpers, call) })).toEqual(["prototype-pollution"]);
  });
});

describe("a later content type", () => {
  it("is not ignored because it sits in a branch", () => {
    const code =
      'require("express")().get("/", (req, res) => { res.type("text/plain"); if (req.query.y) res.type("html"); res.send(req.query.x); });';
    expect(ids({ "a.js": code })).toEqual(["xss"]);
  });
});

/** Seen in Juice Shop's specs: a stubbed `window.location` put back after a test. */
describe("putting the location object back", () => {
  it.each([
    ["the saved object", "const saved = window.location;\nwindow.location = saved;"],
    [
      "a copy with a method replaced",
      "const saved = window.location;\nwindow.location = { ...saved, replace() {} };",
    ],
  ])("is not a redirect: %s", (_name, code) => {
    expect(ids({ "a.js": code })).toEqual([]);
  });

  it("still reports an address saved from the page", () => {
    expect(ids({ "a.js": "const next = location.hash.slice(1);\nwindow.location = next;" })).toEqual([
      "open-redirect",
    ]);
  });
});
