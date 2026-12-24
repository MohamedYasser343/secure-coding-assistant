/** What the findings list and the detail pane show, as plain functions. */
import type { Finding, ScanResult, Severity } from "@sca/engine";

export const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];
/** Highest first. */
const CONFIDENCE: Finding["confidence"][] = ["high", "medium", "low"];
/** The least confidence wanted. */
export type Least = "all" | "medium" | "high";

export interface Filters {
  hidden: ReadonlySet<Severity>;
  type: string;
  confidence: Least;
}

export const NO_FILTERS: Filters = { hidden: new Set(), type: "", confidence: "all" };

export function arrange(findings: readonly Finding[], { hidden, type, confidence }: Filters): Finding[] {
  const least = confidence === "all" ? CONFIDENCE.length - 1 : CONFIDENCE.indexOf(confidence);
  return findings
    .filter(
      (f) =>
        !hidden.has(f.severity) && (!type || f.ruleId === type) && CONFIDENCE.indexOf(f.confidence) <= least,
    )
    .sort(
      (a, b) =>
        SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
        CONFIDENCE.indexOf(a.confidence) - CONFIDENCE.indexOf(b.confidence) ||
        a.file.localeCompare(b.file) ||
        a.line - b.line,
    );
}

/** `undefined` unless the result covers no file at all. */
export function nothingScanned(result: ScanResult) {
  if (result.scannedFiles.length) return undefined;
  return {
    reasons: result.skipped.map((s) => `${s.file}: ${s.reason}`),
    language: result.skipped.some((s) => s.reason === "not the selected language"),
  };
}

/** `stale`: the file changed since the finding was made, so its line numbers no longer hold. */
export function codeShown(finding: Finding, content: string | undefined, resolved: boolean, stale: boolean) {
  const recorded = finding.path.at(-1)!.text;
  if (resolved) return { heading: "Your code before", code: recorded };
  if (content === undefined) return { heading: "Your code", code: "This file is no longer open." };
  if (stale) return { heading: "Your code when scanned", code: recorded };
  const code = content
    .split("\n")
    .slice(finding.line - 1, finding.endLine)
    .join("\n");
  return { heading: "Your code", code };
}
