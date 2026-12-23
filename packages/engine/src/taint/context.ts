import type ts from "typescript";
import type { Collector } from "../findings/collector.ts";
import { createOrigins, type Origins } from "../project/origin.ts";
import type { Project } from "../project/virtual.ts";
import type { Rule, SinkSpec } from "../rules/types.ts";
import type { Limits, RuleId } from "../types.ts";
import { createGuards } from "./guards.ts";
import { createSources } from "./sources.ts";

export interface Context {
  origins: Origins;
  checker: ts.TypeChecker;
  sourceOf: ReturnType<typeof createSources>;
  guardEffect: ReturnType<typeof createGuards>;
  /** Library escapers, by callee, and the rules each one makes a value safe for. */
  sanitizers: Map<string, RuleId[]>;
  limits: Limits;
  collector: Collector;
  callSinks: Map<string, { rule: Rule; sink: SinkSpec & { kind: "call" } }[]>;
  /** A stable number per variable, used in state keys. */
  idOf(node: ts.Node): number;
}

export function createContext(
  project: Project,
  rules: Rule[],
  limits: Limits,
  collector: Collector,
): Context {
  const origins = createOrigins(project);
  const callSinks: Context["callSinks"] = new Map();
  for (const rule of rules) {
    for (const sink of rule.detect.sinks) {
      if (sink.kind !== "call") continue;
      const list = callSinks.get(sink.callee) ?? [];
      list.push({ rule, sink });
      callSinks.set(sink.callee, list);
    }
  }
  const sanitizers: Context["sanitizers"] = new Map();
  for (const rule of rules)
    for (const callee of rule.detect.sanitizers)
      sanitizers.set(callee, [...(sanitizers.get(callee) ?? []), rule.id]);
  const ids = new WeakMap<ts.Node, number>();
  let next = 1;
  return {
    origins,
    checker: project.checker,
    sourceOf: createSources(project, origins),
    guardEffect: createGuards(origins),
    sanitizers,
    limits,
    collector,
    callSinks,
    idOf(node) {
      let id = ids.get(node);
      if (id === undefined) {
        id = next++;
        ids.set(node, id);
      }
      return id;
    },
  };
}
