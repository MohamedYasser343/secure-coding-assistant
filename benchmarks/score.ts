/**
 * Findings from the tools are pooled into one sheet that never says which tool reported
 * a row, judged there, and scored against the ground truth.
 */
import { RULE_IDS, type RuleId } from "../packages/engine/src/rule-ids.ts";
import type { Confidence } from "../packages/engine/src/types.ts";

export type Tool = "sca" | "semgrep";
export type Area = "production" | "test" | "vendored" | "codefix";

export interface Hit {
  tool: Tool;
  project: string;
  type: RuleId | "unsupported";
  file: string;
  line: number;
  confidence?: Confidence | undefined;
}

export interface Row {
  key: string;
  project: string;
  type: string;
  file: string;
  line: number;
  area: Area;
  verdict: "" | "tp" | "fp";
  matches: string;
  by: string;
  note: string;
}

export interface Vulnerability {
  id: string;
  type: RuleId | "unsupported";
  alsoTypes?: RuleId[];
  cwe: number;
  locations: { file: string; line: number }[];
  source: string;
}

export interface Count {
  ok: number;
  of: number;
}

/** What the sheet leaves out, by row key. */
export interface Pool {
  rows: Row[];
  tools: Map<string, Set<Tool>>;
  confidence: Map<string, Confidence>;
}

export interface Score {
  precision: Count;
  recall: Count;
  byType: Record<string, { precision: Count; recall: Count }>;
  byConfidence: Record<Confidence, Count>;
  byArea: Record<Area, Count>;
  missed: string[];
  unsupported: string[];
}

const areaOf = (file: string): Area => {
  if (/(^|\/)codefixes\//.test(file)) return "codefix";
  if (/(^|\/)(node_modules|bower_components|vendor)\/|\.min\.js$/.test(file)) return "vendored";
  if (/(^|\/)(test|tests|__tests__|spec|e2e|cypress)\/|\.(spec|test)\.[cm]?[jt]sx?$/.test(file))
    return "test";
  return "production";
};

const byPlace = (a: Row, b: Row) =>
  a.project.localeCompare(b.project) ||
  a.file.localeCompare(b.file) ||
  a.line - b.line ||
  a.type.localeCompare(b.type);

/** One row per project, type, file and line. Findings of no supported type are left out. */
export function pool(hits: Hit[]): Pool {
  const rows = new Map<string, Row>();
  const tools: Pool["tools"] = new Map();
  const confidence: Pool["confidence"] = new Map();
  for (const hit of hits) {
    if (hit.type === "unsupported") continue;
    const { project, type, file, line } = hit;
    const key = `${project}:${type}:${file}:${line}`;
    rows.set(key, {
      key,
      project,
      type,
      file,
      line,
      area: areaOf(file),
      verdict: "",
      matches: "",
      by: "",
      note: "",
    });
    tools.set(key, (tools.get(key) ?? new Set()).add(hit.tool));
    const levels: Confidence[] = ["low", "medium", "high"];
    if (hit.confidence && levels.indexOf(hit.confidence) > levels.indexOf(confidence.get(key)!))
      confidence.set(key, hit.confidence);
  }
  return { rows: [...rows.values()].sort(byPlace), tools, confidence };
}

/** `fresh` with the verdicts of `old`; throws if a judged row is no longer reported. */
export function merge(fresh: Row[], old: Row[]): Row[] {
  const judged = new Map(old.map((row) => [row.key, row]));
  const merged = fresh.map((row) => {
    const before = judged.get(row.key);
    judged.delete(row.key);
    return before
      ? { ...row, verdict: before.verdict, matches: before.matches, by: before.by, note: before.note }
      : row;
  });
  const lost = [...judged.values()].find((row) => row.verdict);
  if (lost) throw new Error(`judged row is no longer reported: ${lost.key}`);
  return merged;
}

const COLUMNS = [
  "key",
  "project",
  "type",
  "file",
  "line",
  "area",
  "verdict",
  "matches",
  "by",
  "note",
] as const;

export function toCsv(rows: Row[]): string {
  const cell = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
  const lines = rows.map((row) => COLUMNS.map((column) => cell(String(row[column]))).join(","));
  return `${[COLUMNS.join(","), ...lines].join("\n")}\n`;
}

export function fromCsv(text: string): Row[] {
  const records: string[][] = [];
  let record: string[] = [];
  for (const [, quoted, plain, end] of text.matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/g)) {
    record.push(quoted?.replaceAll('""', '"') ?? plain!);
    if (end === ",") continue;
    if (record.length > 1) records.push(record);
    record = [];
  }
  const [header, ...body] = records;
  if (header?.join(",") !== COLUMNS.join(",")) throw new Error("not a triage sheet");
  return body.map((values) => {
    const row = Object.fromEntries(COLUMNS.map((column, index) => [column, values[index] ?? ""]));
    return { ...row, line: Number(row.line) } as Row;
  });
}

const count = (rows: Row[]): Count => ({
  ok: rows.filter((row) => row.verdict === "tp").length,
  of: rows.length,
});

const describes = (entry: Vulnerability, type: string) =>
  entry.type === type || (entry.alsoTypes?.includes(type as RuleId) ?? false);

/** Throws on a row that is unjudged, or that disagrees with the ground truth. */
function check(row: Row, entries: Vulnerability[]): void {
  const fail = (why: string): never => {
    throw new Error(`${row.key}: ${why}`);
  };
  if (row.verdict !== "tp" && row.verdict !== "fp") fail("no verdict");
  if (!row.by.trim()) fail("`by` does not say who judged it");
  const here = entries.filter(
    (entry) =>
      describes(entry, row.type) &&
      entry.locations.some((at) => at.file === row.file && at.line === row.line),
  );
  if (here.length && row.verdict === "fp") fail(`judged false, but the ground truth lists ${here[0]!.id}`);
  if (here.length && !row.matches) fail(`is on a line of ${here[0]!.id} but names no entry`);
  if (!row.matches) return;
  if (row.verdict === "fp") fail("a false positive cannot match an entry");
  const named = entries.find((entry) => entry.id === row.matches);
  if (!named) fail(`no ground-truth entry ${row.matches}`);
  else if (!describes(named, row.type)) fail(`${row.matches} is not of type ${row.type}`);
}

/**
 * One tool's figures. The headline precision, and the figures by type and confidence, are
 * over production code; a vulnerability is found if any true positive row names it.
 */
export function score(
  rows: Row[],
  pooled: Pick<Pool, "tools" | "confidence">,
  truth: Record<string, Vulnerability[]>,
  tool: Tool = "sca",
): Score {
  for (const row of rows) check(row, truth[row.project] ?? []);
  const own = rows.filter((row) => pooled.tools.get(row.key)?.has(tool));
  const production = own.filter((row) => row.area === "production");
  const found = new Set(own.filter((row) => row.verdict === "tp").map((row) => row.matches));
  const entries = Object.values(truth).flat();
  const supported = entries.filter((entry) => entry.type !== "unsupported");
  const recall = (of: Vulnerability[]): Count => ({
    ok: of.filter((entry) => found.has(entry.id)).length,
    of: of.length,
  });

  const byType: Score["byType"] = {};
  for (const type of RULE_IDS) {
    const reported = production.filter((row) => row.type === type);
    const listed = supported.filter((entry) => entry.type === type);
    if (reported.length || listed.length)
      byType[type] = { precision: count(reported), recall: recall(listed) };
  }
  const confidence = (level: Confidence) =>
    count(production.filter((row) => pooled.confidence.get(row.key) === level));
  const area = (name: Area) => count(own.filter((row) => row.area === name));

  return {
    precision: count(production),
    recall: recall(supported),
    byType,
    byConfidence: { high: confidence("high"), medium: confidence("medium"), low: confidence("low") },
    byArea: {
      production: area("production"),
      test: area("test"),
      vendored: area("vendored"),
      codefix: area("codefix"),
    },
    missed: supported.filter((entry) => !found.has(entry.id)).map((entry) => entry.id),
    unsupported: entries.filter((entry) => entry.type === "unsupported").map((entry) => entry.id),
  };
}
