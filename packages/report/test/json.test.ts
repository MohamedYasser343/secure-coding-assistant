// biome-ignore-all lint/suspicious/noExplicitAny: the point is to damage the shape
import { analyze } from "@sca/engine";
import { describe, expect, it } from "vitest";
import { parseJson, toJson } from "../src/index.ts";

const result = () =>
  analyze([
    { path: "a.ts", content: 'import { Pool } from "pg";\nnew Pool().query(location.hash);\n' },
    { path: "b.ts", content: "// sca-ignore code-injection: fixture\neval(location.hash);\n" },
    { path: "c.ts", content: "const = ;" },
  ]);

describe("parseJson", () => {
  it("accepts what toJson writes", () => {
    const written = result();
    expect(written.suppressed).toHaveLength(1);
    expect(parseJson(toJson(written))).toEqual(written);
  });

  it.each([
    ["a numeric file", (r: any) => (r.findings[0].file = 1)],
    ["no path", (r: any) => delete r.findings[0].path],
    ["an empty path", (r: any) => (r.findings[0].path = [])],
    ["a step that is null", (r: any) => (r.findings[0].path = [null])],
    ["an unknown severity", (r: any) => (r.findings[0].severity = "urgent")],
    ["an unknown rule", (r: any) => (r.findings[0].ruleId = "x")],
    ["no explanation", (r: any) => (r.findings[0].explain = {})],
    ["a finding that is null", (r: any) => (r.findings = [null])],
    ["a suppression without reason", (r: any) => delete r.suppressed[0].reason],
    ["a bad skipped entry", (r: any) => (r.skipped = [{ file: {} }])],
    ["a scanned file that is no string", (r: any) => (r.scannedFiles = [1])],
    ["another version", (r: any) => (r.version = 2)],
  ])("rejects %s", (_name, damage) => {
    const data = result();
    damage(data);
    expect(() => parseJson(toJson(data))).toThrow("not a scan report");
  });
});
