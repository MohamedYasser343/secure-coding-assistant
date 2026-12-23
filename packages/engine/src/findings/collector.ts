import ts from "typescript";
import type { Rule, SinkSpec } from "../rules/types.ts";
import type { Confidence, Finding, PathStep } from "../types.ts";
import { fingerprint } from "./fingerprint.ts";

export const textOf = (node: ts.Node) => {
  const text = node.getText().replace(/\s+/g, " ");
  return text.length > 160 ? `${text.slice(0, 157)}...` : text;
};

export function stepAt(node: ts.Node): PathStep {
  const source = node.getSourceFile();
  const { line, character } = source.getLineAndCharacterOfPosition(node.getStart());
  return { file: source.fileName.slice(1), line: line + 1, column: character + 1, text: textOf(node) };
}

function enclosingName(node: ts.Node): string {
  const names: string[] = [];
  for (let parent = node.parent; parent; parent = parent.parent) {
    const name = (parent as ts.NamedDeclaration).name;
    if (name && (ts.isFunctionLike(parent) || ts.isClassLike(parent) || ts.isVariableDeclaration(parent)))
      names.unshift(name.getText());
  }
  return names.join(".");
}

interface Hit {
  rule: Rule;
  sink: SinkSpec;
  node: ts.Node;
  confidence: Confidence;
  path: PathStep[];
  note?: string;
}

const RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };

export function createCollector() {
  const hits = new Map<string, Hit>();

  return {
    add(hit: Hit): void {
      const origin = hit.path[0]!;
      const key = [
        hit.rule.id,
        hit.node.getSourceFile().fileName,
        hit.node.pos,
        origin.file,
        origin.line,
        origin.column,
      ].join("|");
      const existing = hits.get(key);
      if (!existing || RANK[hit.confidence] > RANK[existing.confidence]) hits.set(key, hit);
    },

    findings(): Finding[] {
      const ordered = [...hits.values()].sort(
        (a, b) =>
          a.node.getSourceFile().fileName.localeCompare(b.node.getSourceFile().fileName) ||
          a.node.getStart() - b.node.getStart(),
      );
      const seen = new Map<string, number>();
      return ordered.map(({ rule, sink, node, confidence, path, note }) => {
        const source = node.getSourceFile();
        const start = source.getLineAndCharacterOfPosition(node.getStart());
        const end = source.getLineAndCharacterOfPosition(node.getEnd());
        const file = source.fileName.slice(1);
        const enclosing = enclosingName(node);
        const identity = [rule.id, file, enclosing, textOf(node)].join("|");
        const occurrence = seen.get(identity) ?? 0;
        seen.set(identity, occurrence + 1);
        return {
          ruleId: rule.id,
          title: rule.title,
          severity: sink.severity,
          confidence,
          cwe: sink.cwe,
          owasp: rule.owasp,
          file,
          line: start.line + 1,
          column: start.character + 1,
          endLine: end.line + 1,
          endColumn: end.character + 1,
          path,
          explain: rule.explain,
          ...(note ? { note } : {}),
          fingerprint: fingerprint(rule.id, file, enclosing, textOf(node), occurrence),
        };
      });
    },
  };
}

export type Collector = ReturnType<typeof createCollector>;
