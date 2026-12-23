import { analyze, type ScanResult } from "@sca/engine";
import { describe, expect, it } from "vitest";
import { RULES } from "../../engine/src/rules/registry.ts";
import { toHtml } from "../src/index.ts";

const SECRET = "AKIAIOSFODNN7EXAMPLE";
const HOSTILE = "<img src=x onerror=alert(1)>.ts";
const code = `import { Pool } from "pg";
const pool = new Pool();
export function f(req) {
  pool.query(req.query.q + "</script><script>alert(1)</script>");
  pool.query(req.query.q + "${SECRET}");
  // sca-ignore sql-injection: <b>accepted</b>
  pool.query(req.query.r);
}`;
const result: ScanResult = analyze([
  { path: HOSTILE, content: code },
  { path: "<svg>.ts", content: "const = ;" },
]);
const html = toHtml(result);

describe("html report", () => {
  it("escapes everything that came from the analysed code", () => {
    expect(result.findings.length).toBeGreaterThan(0);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("<b>accepted");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;.ts");
    expect(html).toContain("&lt;/script&gt;&lt;script&gt;");
  });

  it("is one file that loads nothing and allows no script", () => {
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/(?:src|href)=["']https?:/);
  });

  it("never shows a secret", () => {
    expect(html).not.toContain(SECRET);
    expect(html).toContain("AKIA****");
  });

  it("counts what it lists, by severity and by type", () => {
    const count = (label: string) =>
      html.match(new RegExp(`<th scope="row">${label}</th><td>(\\d+)</td>`))?.[1];
    const expected = (match: (f: ScanResult["findings"][number]) => boolean) =>
      String(result.findings.filter(match).length);
    expect(count("Critical")).toBe(expected((f) => f.severity === "critical"));
    expect(count("Low")).toBe("0");
    expect(count("SQL Injection")).toBe(expected((f) => f.ruleId === "sql-injection"));
    expect(html.match(/<article/g)).toHaveLength(result.findings.length);
  });

  it("has the suppressed, skipped and limitation sections", () => {
    for (const heading of ["Suppressed", "Skipped files", "Limitations"])
      expect(html).toContain(`>${heading}</h2>`);
    expect(html).toContain("&lt;b&gt;accepted&lt;/b&gt;");
    expect(html).toContain("A clean report does not prove the code is secure.");
  });

  it("explains every rule in all four ways", () => {
    expect(RULES).toHaveLength(11);
    for (const rule of RULES)
      for (const part of ["why", "attack", "fix", "secureExample"] as const)
        expect(rule.explain[part].trim(), `${rule.id}.${part}`).not.toBe("");
  });
});
