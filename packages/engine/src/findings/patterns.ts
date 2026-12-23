import ts from "typescript";
import type { Origins } from "../project/origin.ts";
import { mask } from "../rules/hardcoded-secret.ts";
import type { Rule } from "../rules/types.ts";
import { type Collector, stepAt } from "./collector.ts";

/** Rules that look at one place at a time and need no data flow. */
export function patternScanner(rules: Rule[], origins: Origins, collector: Collector) {
  return function scan(file: ts.SourceFile): void {
    const visit = (node: ts.Node) => {
      for (const rule of rules) {
        if (rule.detect.kind !== "pattern") continue;
        for (const match of rule.detect.match(node, { origins })) {
          for (const secret of match.secrets ?? []) collector.hide(secret, mask(secret));
          collector.add({
            rule,
            sink: match,
            node: match.node,
            confidence: match.confidence,
            path: [stepAt(match.node)],
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  };
}
