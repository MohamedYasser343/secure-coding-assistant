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

describe("reach of a suppression", () => {
  const MARK = "// sca-ignore sql-injection: admin-only tool";
  const reasons = (body: string) => scan(body).suppressed.map((x) => x.reason);

  it.each([
    ["a marker for another rule", `${MARK}\n// sca-ignore xss: no\n${SINK}`],
    ["the rest of its reason", `${MARK}\n// which nobody else can open\n${SINK}`],
    ["a block comment", `${MARK}\n/*\n * about the query\n */\n${SINK}`],
  ])("passes over %s", (_name, body) => {
    expect(reasons(body)).toEqual(["admin-only tool"]);
  });

  it.each([
    ["past a blank line", `${MARK}\n// more\n\n${SINK}`],
    ["past a line of code", `${MARK}\nconst a = 1;\n${SINK}`],
    ["past code that follows a comment", `${MARK}\n/* a */ const a = 1;\n${SINK}`],
    ["past code that a comment follows", `${MARK}\nconst a = 1; // a\n${SINK}`],
    ["further than the line below a trailing marker", `const a = 1; ${MARK}\nconst b = 2;\n${SINK}`],
  ])("does not reach %s", (_name, body) => {
    expect(scan(body).findings).toHaveLength(1);
  });

  it("passes over stacked JSX comments, but not over an element", () => {
    const view = (between: string) => {
      const content = `export const A = () => (
  <div>
    {/* sca-ignore xss: trusted */}
    ${between}
    <p dangerouslySetInnerHTML={{ __html: location.hash }} />
  </div>
);
`;
      return analyze([f("a.tsx", content)]);
    };
    expect(view("{/* sca-ignore weak-crypto: no */}").suppressed).toHaveLength(1);
    expect(view("<br />").findings).toHaveLength(1);
  });
});

describe("a suppression of an unknown rule", () => {
  const body = `/* about\n   sca-ignore SQL_Injection2: typo\n*/\n${SINK}`;

  it("is listed as skipped, with its line, and the file still counts as scanned", () => {
    const result = scan(body);
    const line =
      handler(body)
        .content.split("\n")
        .findIndex((l) => l.includes("sca-ignore")) + 1;
    expect(result.skipped).toEqual([
      { file: "app.ts", reason: `unknown rule in sca-ignore on line ${line}: SQL_Injection2` },
    ]);
    expect(result.scannedFiles).toEqual(["app.ts"]);
    expect(result.findings).toHaveLength(1);
  });

  it("is listed once, whatever else the comment is near, and without a reason too", () => {
    expect(scan(`// sca-ignore constructor:\n${SINK}`).skipped).toHaveLength(1);
  });

  it("is not listed for a known rule or inside a string", () => {
    expect(scan(`// sca-ignore xss: fine\n${SINK}`).skipped).toEqual([]);
    expect(scan(`const s = "// sca-ignore nope: x";\n${SINK}`).skipped).toEqual([]);
  });

  it("is listed the same when another file is in focus", () => {
    const files = [
      f("a.ts", "// sca-ignore nope: x\nexport const a = 1;\n"),
      f("b.ts", "eval(location.hash);\n"),
    ];
    expect(analyze(files, { focus: "b.ts" }).skipped).toEqual(analyze(files).skipped);
    expect(analyze(files).skipped).toHaveLength(1);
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
