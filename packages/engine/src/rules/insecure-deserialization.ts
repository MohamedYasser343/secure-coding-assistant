import type { Rule, SinkContext, SinkSpec } from "./types.ts";

const base = { cwe: 502, severity: "critical" } as const;

/** js-yaml's load() builds arbitrary JavaScript values before version 4. */
const unsafeYaml = (context: SinkContext) => {
  const [, options] = context.arguments;
  if (options && /schema\s*:\s*[\w.]*(?:JSON_SCHEMA|FAILSAFE_SCHEMA)/.test(options.getText())) return false;
  const major = context.dependencyVersion("js-yaml")?.match(/\d+/)?.[0];
  return major === undefined ? "unknown" : Number(major) < 4;
};

const yaml = (callee: string): SinkSpec => ({
  ...base,
  kind: "call",
  callee,
  args: [0],
  when: unsafeYaml,
  note: "js-yaml version unknown; load() is unsafe below 4.0",
});

export const insecureDeserialization: Rule = {
  id: "insecure-deserialization",
  title: "Insecure Deserialization",
  owasp: "A08:2025 Software or Data Integrity Failures",
  detect: {
    kind: "taint",
    sinks: [
      { ...base, kind: "call", callee: "node-serialize:unserialize", args: [0] },
      yaml("js-yaml:load"),
      yaml("js-yaml:loadAll"),
    ],
    sanitizers: [],
  },
  explain: {
    why: "The data format can describe functions and objects, so reading it can run code chosen by whoever wrote the data.",
    attack:
      "A cookie holding _$$ND_FUNC$$_function(){require('child_process').exec('id')}() runs when it is unserialised.",
    fix: "Exchange plain data with JSON.parse. With js-yaml, upgrade to version 4 or pass a safe schema.",
    secureExample: "const session = JSON.parse(cookie);",
  },
};
