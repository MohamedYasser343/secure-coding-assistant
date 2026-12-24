/** What is needed to compare with Semgrep: its classes as ours, and the files in common. */
import type { RuleId } from "../packages/engine/src/rule-ids.ts";
import type { Vulnerability } from "./score.ts";

const TYPES: Record<number, RuleId> = {
  89: "sql-injection",
  79: "xss",
  80: "xss",
  77: "command-injection",
  78: "command-injection",
  94: "code-injection",
  95: "code-injection",
  96: "code-injection",
  1336: "code-injection",
  22: "path-traversal",
  23: "path-traversal",
  73: "path-traversal",
  706: "path-traversal",
  918: "ssrf",
  502: "insecure-deserialization",
  798: "hardcoded-secret",
  259: "hardcoded-secret",
  321: "hardcoded-secret",
  327: "weak-crypto",
  328: "weak-crypto",
  338: "weak-crypto",
  916: "weak-crypto",
  601: "open-redirect",
  915: "prototype-pollution",
  1321: "prototype-pollution",
};

/** The first listed CWE that is one of our types. */
export function typeOf(cwe: unknown, rule: string): RuleId | "unsupported" {
  for (const entry of [cwe].flat()) {
    const id = Number(/cwe-0*(\d+)/i.exec(String(entry))?.[1]);
    // Some secret rules are filed under "insufficiently protected credentials".
    if (id === 522 && /hardcode|secret|password/i.test(rule)) return "hardcoded-secret";
    const type = TYPES[id];
    if (type) return type;
  }
  return "unsupported";
}

/** The rows and the ground truth restricted to files that both tools read. */
export function bothScanned<R extends { project: string; file: string }>(
  rows: R[],
  truth: Record<string, Vulnerability[]>,
  scanned: Record<string, { sca: string[]; semgrep: string[] }>,
): { rows: R[]; truth: Record<string, Vulnerability[]> } {
  const common = new Map(
    Object.entries(scanned).map(([project, { sca, semgrep }]) => {
      const theirs = new Set(semgrep);
      return [project, new Set(sca.filter((file) => theirs.has(file)))] as const;
    }),
  );
  const shared = (project: string, file: string) => common.get(project)?.has(file) ?? false;
  return {
    rows: rows.filter((row) => shared(row.project, row.file)),
    truth: Object.fromEntries(
      Object.entries(truth).map(([project, entries]) => [
        project,
        entries.filter((entry) => entry.locations.some((at) => shared(project, at.file))),
      ]),
    ),
  };
}
