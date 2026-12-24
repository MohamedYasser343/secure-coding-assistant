/** The demo pairs of the repository: the same folders the engine is tested with. */
const raw = import.meta.glob<string>("../../../fixtures/*/*/{vulnerable,fixed}/**/*", {
  query: "?raw",
  import: "default",
  eager: true,
});

export interface Example {
  id: string;
  vulnerable: Map<string, string>;
  fixed: Map<string, string>;
}

const byId = new Map<string, Example>();
for (const [key, content] of Object.entries(raw)) {
  const [, id, kind, path] = /fixtures\/([^/]+\/[^/]+)\/(vulnerable|fixed)\/(.+)$/.exec(key)!;
  const example = byId.get(id!) ?? { id: id!, vulnerable: new Map(), fixed: new Map() };
  example[kind as "vulnerable" | "fixed"].set(path!, content);
  byId.set(id!, example);
}

export const EXAMPLES: Example[] = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
