import type { ScanResult } from "@sca/engine";
import { RULE_IDS } from "@sca/engine/rule-ids";

export function toJson(result: ScanResult): string {
  return `${JSON.stringify(result, null, 2)}\n`;
}

/** A report can come from anywhere, so every field that is later used is checked. */
type Check = (value: unknown) => boolean;

const text: Check = (v) => typeof v === "string";
const num: Check = (v) => typeof v === "number" && Number.isFinite(v);
const oneOf =
  (...values: unknown[]): Check =>
  (v) =>
    values.includes(v);
const optional =
  (check: Check): Check =>
  (v) =>
    v === undefined || check(v);
const listOf =
  (check: Check, min = 0): Check =>
  (v) =>
    Array.isArray(v) && v.length >= min && v.every(check);
const shape =
  (fields: Record<string, Check>): Check =>
  (v) =>
    typeof v === "object" &&
    v !== null &&
    Object.entries(fields).every(([key, check]) => check((v as Record<string, unknown>)[key]));

const finding = {
  ruleId: oneOf(...RULE_IDS),
  title: text,
  severity: oneOf("critical", "high", "medium", "low"),
  confidence: oneOf("high", "medium", "low"),
  cwe: num,
  owasp: (v: unknown) => v === null || typeof v === "string",
  file: text,
  line: num,
  column: num,
  endLine: num,
  endColumn: num,
  path: listOf(shape({ file: text, line: num, column: num, text }), 1),
  explain: shape({ why: text, attack: text, fix: text, secureExample: text }),
  note: optional(text),
  fingerprint: text,
};

const report = shape({
  version: oneOf(1),
  findings: listOf(shape(finding)),
  suppressed: listOf(shape({ ...finding, reason: text })),
  skipped: listOf(shape({ file: text, reason: text })),
  scannedFiles: listOf(text),
  durationMs: num,
});

export function parseJson(json: string): ScanResult {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    // reported below, like any other wrong shape
  }
  if (!report(data)) throw new Error("not a scan report");
  return data as ScanResult;
}
