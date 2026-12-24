import { describe, expect, it } from "vitest";
import { bothScanned, typeOf } from "../semgrep.ts";

describe("Semgrep comparison", () => {
  it.each([
    [["CWE-89: SQL Injection"], "rules.sqli", "sql-injection"],
    ["cwe-327", "node_md5", "weak-crypto"],
    ["CWE-094: Code Injection", "x", "code-injection"],
    [["CWE-23"], "express_lfr", "path-traversal"],
    ["cwe-522", "hardcoded_passport_secret", "hardcoded-secret"],
    ["cwe-522", "cookie_session_no_path", "unsupported"],
    [["CWE-611"], "xxe", "unsupported"],
    [undefined, "x", "unsupported"],
  ])("maps %j from %s to %s", (cwe, rule, type) => {
    expect(typeOf(cwe, rule)).toBe(type);
  });

  it("compares only the files both tools scanned", () => {
    const rows = [
      { project: "app", file: "a.js" },
      { project: "app", file: "test/b.js" },
    ];
    const entry = (id: string, ...files: string[]) => ({
      id,
      type: "xss" as const,
      cwe: 79,
      locations: files.map((file) => ({ file, line: 1 })),
      source: "",
    });
    const truth = { app: [entry("in", "view.ejs", "a.js"), entry("out", "view.ejs")] };
    const scanned = { app: { sca: ["a.js", "test/b.js"], semgrep: ["a.js", "view.ejs"] } };
    const both = bothScanned(rows, truth, scanned);
    expect(both.rows).toEqual([rows[0]]);
    expect(both.truth.app!.map((e) => e.id)).toEqual(["in"]);
  });
});
