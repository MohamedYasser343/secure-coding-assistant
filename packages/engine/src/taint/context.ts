import type ts from "typescript";
import type { Collector } from "../findings/collector.ts";
import { createOrigins, type Origins } from "../project/origin.ts";
import type { Project } from "../project/virtual.ts";
import type { Rule, SinkSpec } from "../rules/types.ts";
import type { Limits, RuleId } from "../types.ts";
import { createGuards, type GuardEffect } from "./guards.ts";
import { createMergeDetector } from "./merge.ts";
import { createSources } from "./sources.ts";

export interface Sink<K extends SinkSpec["kind"] = SinkSpec["kind"]> {
  rule: Rule;
  sink: SinkSpec & { kind: K };
}

export interface Context {
  origins: Origins;
  checker: ts.TypeChecker;
  sources: ReturnType<typeof createSources>;
  guardEffect: ReturnType<typeof createGuards>;
  /** What a call to a function of the input proves; set by the interpreter. */
  helperGuard(call: ts.CallExpression): GuardEffect;
  /** Library escapers, by callee, and the rules each one makes a value safe for. */
  sanitizers: Map<string, RuleId[]>;
  limits: Limits;
  collector: Collector;
  callSinks: Map<string, Sink<"call">[]>;
  propertySinks: Map<string, Sink<"property-write">[]>;
  jsxSinks: Map<string, Sink<"jsx-attribute">[]>;
  computedSinks: Sink<"computed-write">[];
  mergedParameter: ReturnType<typeof createMergeDetector>;
  dependencyVersion: Project["dependencyVersion"];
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
  const propertySinks: Context["propertySinks"] = new Map();
  const jsxSinks: Context["jsxSinks"] = new Map();
  const computedSinks: Context["computedSinks"] = [];
  const add = <T>(map: Map<string, T[]>, key: string, value: T) =>
    map.set(key, [...(map.get(key) ?? []), value]);
  for (const rule of rules) {
    if (rule.detect.kind !== "taint") continue;
    for (const sink of rule.detect.sinks) {
      if (sink.kind === "call") add(callSinks, sink.callee, { rule, sink });
      else if (sink.kind === "property-write") add(propertySinks, sink.property, { rule, sink });
      else if (sink.kind === "jsx-attribute") add(jsxSinks, sink.attribute, { rule, sink });
      else computedSinks.push({ rule, sink });
    }
  }
  const sanitizers: Context["sanitizers"] = new Map();
  for (const rule of rules)
    for (const callee of rule.detect.kind === "taint" ? rule.detect.sanitizers : [])
      sanitizers.set(callee, [...(sanitizers.get(callee) ?? []), rule.id]);
  const ids = new WeakMap<ts.Node, number>();
  let next = 1;
  const context: Context = {
    origins,
    checker: project.checker,
    sources: createSources(project, origins),
    guardEffect: createGuards(origins, (call) => context.helperGuard(call)),
    helperGuard: () => ({ whenTrue: [], whenFalse: [] }),
    sanitizers,
    limits,
    collector,
    callSinks,
    propertySinks,
    jsxSinks,
    computedSinks,
    mergedParameter: createMergeDetector(origins),
    dependencyVersion: project.dependencyVersion,
    idOf(node) {
      let id = ids.get(node);
      if (id === undefined) {
        id = next++;
        ids.set(node, id);
      }
      return id;
    },
  };
  return context;
}
