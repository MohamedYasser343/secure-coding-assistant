import type { Confidence, PathStep, RuleId } from "../types.ts";
import type { Fact } from "./guards.ts";

export interface Flow {
  source: { kind: "external"; id: string; upload?: true } | { kind: "param"; index: number; path: string[] };
  /** Rules this value is safe for, and half-proofs towards one. */
  cleared: ReadonlySet<RuleId | Fact>;
  confidence: Confidence;
  steps: PathStep[];
}

/** Variable or property path (`12.query.id`) to the flows it holds. An empty list means known clean. */
export type State = Map<string, Flow[]>;

const RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };
const MAX_FLOWS = 16;

export const lowest = (a: Confidence, b: Confidence): Confidence => (RANK[a] <= RANK[b] ? a : b);

const identity = (flow: Flow) =>
  `${flow.source.kind === "external" ? flow.source.id : `p${flow.source.index}.${flow.source.path.join(".")}`}|${[...flow.cleared].sort()}`;

/** Deduplicated by source and cleared rules; the strongest confidence wins. */
export function union(...lists: Flow[][]): Flow[] {
  const merged = new Map<string, Flow>();
  for (const flow of lists.flat()) {
    const key = identity(flow);
    const existing = merged.get(key);
    if (!existing || RANK[flow.confidence] > RANK[existing.confidence]) merged.set(key, flow);
  }
  // over the cap, the flows that are safe for the fewest rules are the ones worth keeping
  const flows = [...merged.values()];
  return flows.length <= MAX_FLOWS
    ? flows
    : flows.sort((a, b) => a.cleared.size - b.cleared.size).slice(0, MAX_FLOWS);
}

/** What `key` holds: its own entry, else that of the closest enclosing path. */
export function lookup(state: State, key: string): Flow[] | undefined {
  for (let prefix = key; ; prefix = prefix.slice(0, prefix.lastIndexOf("."))) {
    const flows = state.get(prefix);
    if (flows) return flows;
    if (!prefix.includes(".")) return undefined;
  }
}

/** `fallback` supplies what a key holds in a state that never assigned it, such as a request source. */
export function join(a: State, b: State, fallback: (key: string) => Flow[]): State {
  const result: State = new Map();
  for (const key of new Set([...a.keys(), ...b.keys()]))
    result.set(key, union(lookup(a, key) ?? fallback(key), lookup(b, key) ?? fallback(key)));
  return result;
}

export const sameState = (a: State, b: State): boolean =>
  a.size === b.size &&
  [...a].every(([key, flows]) => {
    const other = b.get(key);
    return other !== undefined && flows.map(identity).sort().join() === other.map(identity).sort().join();
  });

export function assign(state: State, key: string, flows: Flow[]): void {
  for (const existing of state.keys()) if (existing.startsWith(`${key}.`)) state.delete(existing);
  state.set(key, flows);
}
