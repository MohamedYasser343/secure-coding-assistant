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
