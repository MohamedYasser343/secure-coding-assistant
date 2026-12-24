import ts from "typescript";
import { RULE_IDS } from "../rule-ids.ts";
import type { Finding, ScanResult, SkippedFile } from "../types.ts";

/** `sca-ignore <rule-id>: <reason>` in a comment. Without a reason it does nothing. */
const MARKER = /sca-ignore[ \t]+([^\s:]+)[ \t]*:(.*)/;
const KNOWN: ReadonlySet<string> = new Set(RULE_IDS);

interface Marker {
  /** The lines it covers: its own, and the first below it that is not only comment. */
  lines: number[];
  rule: string;
  reason: string;
  /** Where the words `sca-ignore` are. */
  writtenOn: number;
}

/** Lines, from 1, that hold a comment and no code. A blank line is not one. */
function commentLines(text: string, comments: ts.CommentRange[]): Set<number> {
  let marked = "";
  let done = 0;
  for (const { pos, end } of comments.sort((a, b) => a.pos - b.pos)) {
    if (pos < done) continue;
    marked += text.slice(done, pos) + text.slice(pos, end).replace(/[^\s]/g, "\0");
    done = end;
  }
  marked += text.slice(done);
  const lines = new Set<number>();
  // the line breaks TypeScript counts
  marked.split(/\r\n|[\n\r\u2028\u2029]/).forEach((line, index) => {
    const rest = line.trim();
    if (rest && !rest.replaceAll("\0", "").trim()) lines.add(index + 1);
  });
  return lines;
}

/** Read from real comments only, so the same text inside a string is ignored. */
function markersIn(file: ts.SourceFile): Marker[] {
  const text = file.text;
  if (!text.includes("sca-ignore")) return [];
  const seen = new Set<number>();
  const comments: ts.CommentRange[] = [];
  const read = (ranges: readonly ts.CommentRange[] | undefined) => {
    for (const range of ranges ?? []) {
      if (seen.has(range.pos)) continue;
      seen.add(range.pos);
      comments.push(range);
    }
  };
  const emptyBraces: ts.CommentRange[] = [];
  const visit = (node: ts.Node) => {
    read(ts.getLeadingCommentRanges(text, node.pos));
    read(ts.getTrailingCommentRanges(text, node.end));
    // `{/* … */}` is how JSX writes a comment
    if (ts.isJsxExpression(node) && !node.expression)
      emptyBraces.push({
        pos: node.getStart(file),
        end: node.end,
        kind: ts.SyntaxKind.MultiLineCommentTrivia,
      });
    for (const child of node.getChildren(file)) visit(child);
  };
  visit(file);

  const lineAt = (position: number) => file.getLineAndCharacterOfPosition(position).line + 1;
  const onlyComment = commentLines(text, [...emptyBraces, ...comments]);
  // from the bottom up, so that a long run of comments is walked once
  const codeBelow = new Map<number, number>();
  for (const line of [...onlyComment].reverse()) codeBelow.set(line, codeBelow.get(line + 1) ?? line + 1);
  const markers: Marker[] = [];
  for (const range of comments) {
    const found = MARKER.exec(text.slice(range.pos, range.end));
    if (!found) continue;
    const written = found[2]!.trim();
    const reason = (written.endsWith("*/") ? written.slice(0, -2) : written).trim();
    const own = lineAt(range.end);
    const below = codeBelow.get(own + 1) ?? own + 1;
    markers.push({
      lines: [own, below],
      rule: found[1]!,
      reason,
      writtenOn: lineAt(range.pos + found.index),
    });
  }
  return markers;
}

export function suppress(
  findings: Finding[],
  files: readonly ts.SourceFile[],
): Pick<ScanResult, "findings" | "suppressed"> & { unknownRules: SkippedFile[] } {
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
  const unknownRules = [...markers].flatMap(([file, list]) =>
    list
      .filter((m) => !KNOWN.has(m.rule))
      .map((m) => ({ file, reason: `unknown rule in sca-ignore on line ${m.writtenOn}: ${m.rule}` })),
  );
  const kept: Finding[] = [];
  const suppressed: ScanResult["suppressed"] = [];
  for (const finding of findings) {
    const marker = markers
      .get(finding.file)
      ?.find((m) => m.reason && m.rule === finding.ruleId && m.lines.includes(finding.line));
    if (marker) suppressed.push({ ...finding, reason: marker.reason });
    else kept.push(finding);
  }
  return { findings: kept, suppressed, unknownRules };
}
