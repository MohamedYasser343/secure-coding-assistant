import type { Finding, ScanResult } from "@sca/engine";
import { describe, expect, it } from "vitest";
import { arrange, codeShown, nothingScanned } from "../src/findings/view.ts";

const finding = (severity: string, confidence: string, file: string, line: number) =>
  ({ severity, confidence, file, line, ruleId: "r" }) as unknown as Finding;
const all = { hidden: new Set<never>(), type: "", confidence: "all" as const };

describe("arrange", () => {
  const findings = [
    finding("low", "high", "a.js", 1),
    finding("high", "low", "a.js", 1),
    finding("high", "high", "b.js", 1),
    finding("high", "high", "a.js", 9),
    finding("high", "high", "a.js", 2),
    finding("high", "medium", "a.js", 1),
  ];
  const key = (f: Finding) => `${f.severity} ${f.confidence} ${f.file}:${f.line}`;

  it("sorts by severity, confidence, file and line", () => {
    expect(arrange(findings, all).map(key)).toEqual([
      "high high a.js:2",
      "high high a.js:9",
      "high high b.js:1",
      "high medium a.js:1",
      "high low a.js:1",
      "low high a.js:1",
    ]);
  });

  it("filters by the least confidence wanted", () => {
    expect(arrange(findings, { ...all, confidence: "medium" })).toHaveLength(5);
    expect(arrange(findings, { ...all, confidence: "high" })).toHaveLength(4);
  });
});

describe("nothingScanned", () => {
  const result = (scannedFiles: string[], reason: string) =>
    ({ scannedFiles, skipped: [{ file: "a.ts", reason }] }) as unknown as ScanResult;

  it("says why, and points to Language when that is why", () => {
    expect(nothingScanned(result([], "syntax error"))).toEqual({
      reasons: ["a.ts: syntax error"],
      language: false,
    });
    expect(nothingScanned(result([], "not the selected language"))?.language).toBe(true);
    expect(nothingScanned(result(["b.js"], "syntax error"))).toBeUndefined();
  });
});

describe("codeShown", () => {
  const at = { line: 2, endLine: 2, path: [{ text: "eval(x)" }] } as unknown as Finding;

  it("shows the lines of the file only while they are the ones that were scanned", () => {
    expect(codeShown(at, "1;\neval(x);", false, false)).toEqual({ heading: "Your code", code: "eval(x);" });
    expect(codeShown(at, "let a=;\n1;\neval(x);", false, true)).toEqual({
      heading: "Your code when scanned",
      code: "eval(x)",
    });
    expect(codeShown(at, "1;", true, true)).toEqual({ heading: "Your code before", code: "eval(x)" });
    expect(codeShown(at, undefined, false, false).code).toBe("This file is no longer open.");
  });
});
