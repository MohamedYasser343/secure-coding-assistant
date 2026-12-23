import type ts from "typescript";
import type { Origins } from "../project/origin.ts";
import type { Confidence, Explain, RuleId, Severity } from "../types.ts";

export interface SinkContext {
  /** The call, assignment or JSX attribute that is the sink. */
  node: ts.Node;
  arguments: readonly ts.Expression[];
  /** The dangerous expression being checked. */
  value: ts.Expression;
  origins: Origins;
  /** Whether input reaches `expression`, as far as this rule is concerned. */
  isInput(expression: ts.Expression): boolean;
  /** The range a package.json in the input asks for. */
  dependencyVersion(name: string): string | undefined;
}

export type SinkSpec = {
  cwe: number;
  severity: Severity;
  when?: (context: SinkContext) => boolean | "unknown";
  /** Added to the finding when `when` cannot tell. */
  note?: string;
} & (
  | {
      kind: "call";
      callee: string;
      args: number[];
      /** For an object written in place: the only properties that are dangerous. */
      pick?: string[];
    }
  | { kind: "property-write"; property: string; object?: string }
  | { kind: "jsx-attribute"; attribute: string }
  | { kind: "computed-write" }
);

export interface PatternContext {
  origins: Origins;
}

export interface PatternMatch {
  node: ts.Node;
  cwe: number;
  severity: Severity;
  confidence: Confidence;
  /** Text that must not appear anywhere in the result. */
  secrets?: string[];
}

export interface Rule {
  id: RuleId;
  title: string;
  owasp: string | null;
  detect:
    | { kind: "taint"; sinks: SinkSpec[]; sanitizers: string[] }
    | { kind: "pattern"; match(node: ts.Node, context: PatternContext): PatternMatch[] };
  explain: Explain;
}
