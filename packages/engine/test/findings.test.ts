import { describe, expect, it } from "vitest";
import { analyze, resolvedSince } from "../src/index.ts";
import { f, handler } from "./helpers.ts";

const SINK = "pool.query(req.query.a);";
const scan = (body: string) => analyze([handler(body)]);

describe("suppression", () => {
  it.each([
    ["on the line above", `// sca-ignore sql-injection: admin-only tool\n${SINK}`],
    ["on the same line", `${SINK} // sca-ignore sql-injection: admin-only tool`],
    ["as a block comment", `/* sca-ignore sql-injection: admin-only tool */\n${SINK}`],
  ])("moves a finding aside with its reason %s", (_name, body) => {
    const result = scan(body);
    expect(result.findings).toEqual([]);
    expect(result.suppressed.map((x) => [x.ruleId, x.reason])).toEqual([
      ["sql-injection", "admin-only tool"],
    ]);
  });

  it.each([
    ["without a reason", `// sca-ignore sql-injection\n${SINK}`],
    ["with an empty reason", `// sca-ignore sql-injection:   \n${SINK}`],
    ["for another rule", `// sca-ignore xss: no\n${SINK}`],
    ["two lines above", `// sca-ignore sql-injection: no\n\n${SINK}`],
    ["when the marker is only inside a string", `const s = "// sca-ignore sql-injection: no";\n${SINK}`],
  ])("has no effect %s", (_name, body) => {
    expect(scan(body).findings).toHaveLength(1);
  });
});

describe("resolvedSince", () => {
  const before = scan(SINK);
  const resolved = (after: ReturnType<typeof analyze>) => resolvedSince(after, before).map((x) => x.ruleId);

  it("lists a finding whose code was fixed", () => {
    expect(resolved(scan('pool.query("SELECT $1", [req.query.a]);'))).toEqual(["sql-injection"]);
  });

  it.each([
    ["the finding is still there, further down", () => scan(`\n\n\n${SINK}`)],
    ["the file is gone", () => analyze([f("other.ts", "export const a = 1;")])],
    ["the file no longer parses", () => analyze([f("app.ts", "const = ;")])],
    ["it was suppressed", () => scan(`// sca-ignore sql-injection: accepted\n${SINK}`)],
  ])("lists nothing when %s", (_name, after) => {
    expect(resolved(after())).toEqual([]);
  });
});

describe("resolvedSince and rewritten sinks", () => {
  const code = (sql: string) =>
    analyze([
      { path: "a.ts", content: `import { Pool } from "pg";\nnew Pool().query(${sql} + location.hash);\n` },
    ]);

  it("does not call a finding resolved while the file has a new one of the same rule", () => {
    expect(resolvedSince(code('"b"'), code('"a"'))).toEqual([]);
  });
});

describe("resolvedSince and the files of a path", () => {
  const files = (route: string) => [
    {
      path: "db.js",
      content: 'const { Pool } = require("pg");\nexports.run = (q) => new Pool().query(q);\n',
    },
    { path: "route.js", content: route },
  ];
  const route = 'require("./db").run("x" + location.hash);\n';

  it("needs every file on the path to have been scanned", () => {
    const before = analyze(files(route));
    expect(before.findings).toHaveLength(1);
    expect(resolvedSince(analyze(files("const = ;")), before)).toEqual([]);
    expect(resolvedSince(analyze(files("1;")), before)).toHaveLength(1);
  });
});
