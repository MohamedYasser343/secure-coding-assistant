import type ts from "typescript";
import type { Confidence, PathStep, RuleId } from "../types.ts";
import type { Sink } from "./context.ts";
import type { Flow } from "./flow.ts";
import type { Fact } from "./guards.ts";

/** A sink that a function reaches with one of its own parameters. */
export interface ParamSink {
  param: number;
  entry: Sink;
  node: ts.Node;
  /** From the parameter to the sink. */
  steps: PathStep[];
  cleared: ReadonlySet<RuleId | Fact>;
  confidence: Confidence;
  note?: string;
  /** The sink matters only if one of these parameters carries input too: the other key of `t[a][b]`. */
  also?: Flow[];
  /** Calls between this function and the sink. */
  hops: number;
}

export interface ParamGuard {
  param: number;
  rules: RuleId[];
  /** `true`: only when the answer is truthy. `no-throw`: whenever the call comes back. */
  holdsWhen: "true" | "no-throw";
}

export interface Summary {
  sinks: ParamSink[];
  /** What the function hands back: its own sources, or parameters by position. */
  returns: Flow[];
  guards: ParamGuard[];
}

export const EMPTY: Summary = { sinks: [], returns: [], guards: [] };

/** How deep summaries are computed on the call stack before a callee counts as unknown. */
const MAX_NESTING = 32;
const MAX_PASSES = 3;
const MAX_SINKS = 100;

const sinkKey = (s: ParamSink) =>
  `${s.param}:${s.entry.rule.id}:${s.node.pos}:${s.node.getSourceFile().fileName}:${[...s.cleared].sort()}:${s.also?.map((f) => (f.source.kind === "param" ? f.source.index : "")).sort()}`;

/** One entry per parameter and sink, however many routes lead there; the shortest route stands for it. */
function distinct(sinks: ParamSink[]): ParamSink[] {
  const best = new Map<string, ParamSink>();
  for (const sink of sinks) {
    const existing = best.get(sinkKey(sink));
    if (!existing || sink.hops < existing.hops) best.set(sinkKey(sink), sink);
  }
  return [...best.values()].slice(0, MAX_SINKS);
}

const signature = (summary: Summary) =>
  [
    ...summary.sinks.map(sinkKey),
    ...summary.returns.map(
      (r) => `${r.source.kind === "param" ? r.source.index : r.source.id}:${[...r.cleared].sort()}`,
    ),
    ...summary.guards.map((g) => `${g.param}:${g.holdsWhen}:${g.rules}`),
  ]
    .sort()
    .join("|");

/**
 * Computed on demand and remembered. A function met again while it is being computed answers with what
 * is known so far. Anything built on such an answer is kept only until the outermost computation
 * finishes, and that one is repeated until its own answer stops changing. Every function is therefore
 * computed once per pass, however tangled the calls are.
 */
export function createSummaries(compute: (fn: ts.SignatureDeclaration) => Summary) {
  const done = new Map<ts.SignatureDeclaration, Summary>();
  const running = new Map<ts.SignatureDeclaration, Summary>();
  const partial = new Map<ts.SignatureDeclaration, Summary>();
  /** Counts answers that were not final. */
  let provisional = 0;

  const run = (fn: ts.SignatureDeclaration) => {
    const result = compute(fn);
    return { ...result, sinks: distinct(result.sinks) };
  };

  return function summarize(fn: ts.SignatureDeclaration): Summary | undefined {
    const known = done.get(fn);
    if (known) return known;
    const current = running.get(fn) ?? partial.get(fn);
    if (current) {
      provisional++;
      return current;
    }
    if (running.size >= MAX_NESTING) return undefined;

    const outermost = running.size === 0;
    const before = provisional;
    running.set(fn, EMPTY);
    let result: Summary;
    try {
      result = run(fn);
      if (outermost) {
        for (let pass = 1; pass < MAX_PASSES && provisional !== before; pass++) {
          if (signature(result) === signature(running.get(fn)!)) break;
          running.set(fn, result);
          partial.clear();
          result = run(fn);
        }
      }
    } finally {
      // a function that failed must not look as if it were still being computed
      running.delete(fn);
    }

    if (outermost) partial.clear();
    if (outermost || provisional === before) done.set(fn, result);
    else partial.set(fn, result);
    return result;
  };
}
