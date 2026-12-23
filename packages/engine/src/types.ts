import type { RuleId } from "./rule-ids.ts";

export type { RuleId };

export type Severity = "critical" | "high" | "medium" | "low";
export type Confidence = "high" | "medium" | "low";

/** `path` is "/"-separated and relative to the project root. */
export interface SourceFile {
  path: string;
  content: string;
}

export interface PathStep {
  file: string;
  line: number;
  column: number;
  text: string;
}

export interface Explain {
  why: string;
  attack: string;
  fix: string;
  secureExample: string;
}

export interface Finding {
  ruleId: RuleId;
  title: string;
  severity: Severity;
  confidence: Confidence;
  cwe: number;
  /** null when OWASP Top 10:2025 does not map the CWE. */
  owasp: string | null;
  file: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  path: PathStep[];
  explain: Explain;
  note?: string;
  fingerprint: string;
}

export interface SkippedFile {
  file: string;
  reason: string;
}

export interface ScanResult {
  version: 1;
  findings: Finding[];
  suppressed: (Finding & { reason: string })[];
  skipped: SkippedFile[];
  scannedFiles: string[];
  durationMs: number;
}

export interface Limits {
  maxFiles: number;
  maxFileBytes: number;
  callDepth: number;
  maxPathSteps: number;
}

export interface AnalyzeOptions {
  language?: "javascript" | "typescript" | "auto";
  limits?: Partial<Limits>;
  timeoutMs?: number;
  /**
   * Report on this file only, walking just the files that can matter for it. Every file is still
   * pattern-scanned, so that secrets stay masked. `skipped` is that of the whole project.
   */
  focus?: string;
  /** From `createParseCache`, for a caller that scans the same project again and again. */
  cache?: import("./project/virtual.ts").ParseCache;
}
