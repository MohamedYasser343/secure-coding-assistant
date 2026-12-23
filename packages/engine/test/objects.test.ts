import { describe, expect, it } from "vitest";
import { analyze } from "../src/index.ts";
import { f } from "./helpers.ts";

const route = (body: string, prelude = "") => {
  const code = `import express from "express";\nimport yaml from "js-yaml";\nconst app = express();\n${prelude}\napp.post("/", (req, res) => {\nconst { a, b, doc } = req.body;\n${body}\n});`;
  return f("a.js", code);
};
const pkg = (range: string) => f("package.json", JSON.stringify({ dependencies: { "js-yaml": range } }));
const rules = (body: string, prelude = "") =>
  analyze([route(body, prelude)]).findings.map((finding) => finding.ruleId);

describe("prototype pollution", () => {
  it.each([
    ["only __proto__ rejected", 'if (a === "__proto__") return;\nstore[a][b] = 1;'],
    ["only a log", 'if (a === "__proto__" || a === "constructor") console.log(a);\nstore[a][b] = 1;'],
  ])("reports: %s", (_name, body) => {
    expect(rules(body, "const store = {};")).toEqual(["prototype-pollution"]);
  });

  it("says OWASP does not map it", () => {
    expect(analyze([route("x[a][b] = 1;", "const x = {};")]).findings[0]!.owasp).toBeNull();
  });

  it.each([
    [
      "two separate checks",
      'if (a === "__proto__") return;\nif (a === "constructor") return;\nstore[a][b] = 1;',
    ],
    ["a denylist", 'if (["__proto__", "constructor", "prototype"].includes(a)) return;\nstore[a][b] = 1;'],
    ["one computed level", "store[a] = b;"],
    ["a constant first key", 'store["x"][b] = 1;'],
    ["an object without a prototype", "const bare = Object.create(null);\nbare[a][b] = 1;"],
  ])("ignores: %s", (_name, body) => {
    expect(rules(body, "const store = {};")).toEqual([]);
  });
});

describe("insecure deserialization", () => {
  const load = route("yaml.load(doc);");

  it("is silent from js-yaml 4", () => {
    expect(analyze([load, pkg("^4.1.0")]).findings).toEqual([]);
  });

  it("is low confidence with a note when the version is unknown", () => {
    const [finding, ...rest] = analyze([load]).findings;
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      ruleId: "insecure-deserialization",
      confidence: "low",
      note: "js-yaml version unknown; load() is unsafe below 4.0",
    });
  });

  it("accepts a safe schema on old versions", () => {
    expect(analyze([route("yaml.load(doc, { schema: yaml.JSON_SCHEMA });"), pkg("3.14.1")]).findings).toEqual(
      [],
    );
  });
});
