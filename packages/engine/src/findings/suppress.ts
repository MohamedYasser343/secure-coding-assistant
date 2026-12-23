import ts from "typescript";
import type { Finding, RuleId, ScanResult } from "../types.ts";

/** `sca-ignore <rule-id>: <reason>` in a comment. Without a reason it does nothing. */
const MARKER = /sca-ignore[ \t]+([a-z-]+)[ \t]*:(.*)/;

interface Marker {
  line: number;
  rule: RuleId;
  reason: string;
}

/** Read from real comments only, so the same text inside a string is ignored. */
function markersIn(file: ts.SourceFile): Marker[] {
  const text = file.text;
  if (!text.includes("sca-ignore")) return [];
  const seen = new Set<number>();
  const markers: Marker[] = [];
  const read = (ranges: readonly ts.CommentRange[] | undefined) => {
    for (const range of ranges ?? []) {
      if (seen.has(range.pos)) continue;
      seen.add(range.pos);
      const found = MARKER.exec(text.slice(range.pos, range.end));
      if (!found) continue;
      const written = found[2]!.trim();
      const reason = (written.endsWith("*/") ? written.slice(0, -2) : written).trim();
      if (!reason) continue;
      const line = file.getLineAndCharacterOfPosition(range.end).line + 1;
      markers.push({ line, rule: found[1] as RuleId, reason });
    }
  };
  const visit = (node: ts.Node) => {
    read(ts.getLeadingCommentRanges(text, node.pos));
    read(ts.getTrailingCommentRanges(text, node.end));
    for (const child of node.getChildren(file)) visit(child);
  };
  visit(file);
  return markers;
}

/** A marker covers a finding on its own line or the line below. */
export function suppress(
  findings: Finding[],
  files: readonly ts.SourceFile[],
): Pick<ScanResult, "findings" | "suppressed"> {
  const markers = new Map(
    files.map((file) => {
      // a file too deeply nested to walk simply has no markers
      try {
        return [file.fileName.slice(1), markersIn(file)];
      } catch {
        return [file.fileName.slice(1), []];
      }
    }),
  );
  const kept: Finding[] = [];
  const suppressed: ScanResult["suppressed"] = [];
  for (const finding of findings) {
    const marker = markers
      .get(finding.file)
      ?.find((m) => m.rule === finding.ruleId && (finding.line === m.line || finding.line === m.line + 1));
    if (marker) suppressed.push({ ...finding, reason: marker.reason });
    else kept.push(finding);
  }
  return { findings: kept, suppressed };
}
