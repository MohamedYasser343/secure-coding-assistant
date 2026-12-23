import type ts from "typescript";
import type { Explain, RuleId, Severity } from "../types.ts";

export interface SinkContext {
  node: ts.CallExpression | ts.NewExpression;
}

export type SinkSpec = {
  cwe: number;
  severity: Severity;
  when?: (context: SinkContext) => boolean | "unknown";
} & (
  | { kind: "call"; callee: string; args: number[] }
  | { kind: "property-write"; property: string; object?: string }
  | { kind: "jsx-attribute"; attribute: string }
  | { kind: "computed-write" }
);

export interface Rule {
  id: RuleId;
  title: string;
  owasp: string | null;
  detect: { kind: "taint"; sinks: SinkSpec[]; sanitizers: string[] };
  explain: Explain;
}
