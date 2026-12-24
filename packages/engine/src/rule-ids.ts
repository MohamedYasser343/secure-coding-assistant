/** No compiler here: report validation in the web UI imports this. */
export const RULE_IDS = [
  "sql-injection",
  "xss",
  "command-injection",
  "code-injection",
  "path-traversal",
  "ssrf",
  "insecure-deserialization",
  "hardcoded-secret",
  "weak-crypto",
  "open-redirect",
  "prototype-pollution",
] as const;

export type RuleId = (typeof RULE_IDS)[number];
