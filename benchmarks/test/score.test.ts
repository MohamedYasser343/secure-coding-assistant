import { describe, expect, it } from "vitest";
import { fromCsv, type Hit, merge, pool, type Row, score, toCsv, type Vulnerability } from "../score.ts";

const truth: Record<string, Vulnerability[]> = {
  app: [
    {
      id: "app/sqli",
      type: "sql-injection",
      cwe: 89,
      locations: [
        { file: "src/db.js", line: 10 },
        { file: "src/db.js", line: 11 },
      ],
      source: "reading the code",
    },
    {
      id: "app/yaml",
      type: "insecure-deserialization",
      alsoTypes: ["code-injection"],
      cwe: 502,
      locations: [{ file: "src/yaml.js", line: 3 }],
      source: "reading the code",
    },
    {
      id: "app/xxe",
      type: "unsupported",
      cwe: 611,
      locations: [{ file: "src/xml.js", line: 1 }],
      source: "reading the code",
    },
  ],
};

const hit = (over: Partial<Hit> = {}): Hit => ({
  tool: "sca",
  project: "app",
  type: "sql-injection",
  file: "src/db.js",
  line: 10,
  confidence: "high",
  ...over,
});

/** Every row judged: true positives are the lines named in `matches`. */
const judged = (rows: Row[], matches: Record<string, string> = {}): Row[] =>
  rows.map((row) => ({
    ...row,
    verdict: `${row.file}:${row.line}` in matches ? "tp" : "fp",
    matches: matches[`${row.file}:${row.line}`] ?? "",
    by: "tester",
  }));

describe("scoring", () => {
  it("counts a vulnerability reported at two lines once", () => {
    const pooled = pool([hit(), hit({ line: 11 })]);
    const rows = judged(pooled.rows, { "src/db.js:10": "app/sqli", "src/db.js:11": "app/sqli" });
    const result = score(rows, pooled, truth);
    expect(result.precision).toEqual({ ok: 2, of: 2 });
    expect(result.recall).toEqual({ ok: 1, of: 2 });
  });

  it("leaves unsupported types out of recall and lists them", () => {
    const pooled = pool([hit()]);
    const result = score(judged(pooled.rows, { "src/db.js:10": "app/sqli" }), pooled, truth);
    expect(result.recall.of).toBe(2);
    expect(result.unsupported).toEqual(["app/xxe"]);
    expect(result.missed).toEqual(["app/yaml"]);
  });

  it("refuses a sheet with a blank verdict or a blank `by`", () => {
    const pooled = pool([hit()]);
    const [row] = judged(pooled.rows, { "src/db.js:10": "app/sqli" });
    expect(() => score([{ ...row!, verdict: "" }], pooled, truth)).toThrow(row!.key);
    expect(() => score([{ ...row!, by: " " }], pooled, truth)).toThrow(row!.key);
  });

  it("refuses a sheet that contradicts the ground truth", () => {
    const pooled = pool([hit()]);
    const [row] = judged(pooled.rows, { "src/db.js:10": "app/sqli" });
    for (const wrong of [
      { matches: "app/nothing" },
      { matches: "app/yaml" }, // another type
      { matches: "" }, // a true positive on a listed line that names no entry
      { verdict: "fp" as const, matches: "" }, // a listed flaw judged false
    ])
      expect(() => score([{ ...row!, ...wrong }], pooled, truth)).toThrow(row!.key);
  });

  it("accepts an alternate type named by the entry", () => {
    const pooled = pool([hit({ type: "code-injection", file: "src/yaml.js", line: 3 })]);
    const rows = judged(pooled.rows, { "src/yaml.js:3": "app/yaml" });
    expect(score(rows, pooled, truth).recall).toEqual({ ok: 1, of: 2 });
  });

  it("keeps test, vendored and codefix rows out of the production figures", () => {
    const pooled = pool([
      hit(),
      hit({ file: "test/db.spec.js" }),
      hit({ file: "app/assets/vendor/lib.js" }),
      hit({ file: "data/static/codefixes/login_1.ts", confidence: "low" }),
    ]);
    expect(pooled.rows.map((row) => row.area).sort()).toEqual(["codefix", "production", "test", "vendored"]);
    const result = score(judged(pooled.rows, { "src/db.js:10": "app/sqli" }), pooled, truth);
    expect(result.precision).toEqual({ ok: 1, of: 1 });
    expect(result.byArea.test).toEqual({ ok: 0, of: 1 });
    expect(result.byConfidence.low).toEqual({ ok: 0, of: 0 });
    expect(result.byType["sql-injection"]).toEqual({
      precision: { ok: 1, of: 1 },
      recall: { ok: 1, of: 1 },
    });
  });

  it("keeps the highest confidence when one row is reported twice", () => {
    const pooled = pool([hit({ confidence: "high" }), hit({ confidence: "low" })]);
    expect([...pooled.confidence.values()]).toEqual(["high"]);
  });

  it("scores each tool on its own rows", () => {
    const pooled = pool([hit(), hit({ tool: "semgrep", file: "src/other.js", confidence: undefined })]);
    const rows = judged(pooled.rows, { "src/db.js:10": "app/sqli" });
    expect(score(rows, pooled, truth, "sca").precision).toEqual({ ok: 1, of: 1 });
    expect(score(rows, pooled, truth, "semgrep").precision).toEqual({ ok: 0, of: 1 });
    expect(score(rows, pooled, truth, "semgrep").recall).toEqual({ ok: 0, of: 2 });
  });

  it("does not put the tool name in the sheet", () => {
    const pooled = pool([hit(), hit({ tool: "semgrep" })]);
    expect(pooled.rows).toHaveLength(1);
    expect(toCsv(pooled.rows)).not.toMatch(/sca|semgrep/);
  });

  it("reads back what it writes, and keeps verdicts when pooled again", () => {
    const pooled = pool([hit()]);
    const old = judged(pooled.rows, { "src/db.js:10": "app/sqli" });
    old[0]!.note = 'a "quoted", note\nover two lines';
    expect(fromCsv(toCsv(old))).toEqual(old);
    const again = pool([hit(), hit({ tool: "semgrep", line: 40 })]);
    const merged = merge(again.rows, old);
    expect(merged.map((row) => row.verdict)).toEqual(["tp", ""]);
    expect(() => merge([], old)).toThrow(old[0]!.key);
  });
});
