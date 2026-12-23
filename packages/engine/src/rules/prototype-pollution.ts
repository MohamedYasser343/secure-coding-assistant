import type { Rule } from "./types.ts";

export const prototypePollution: Rule = {
  id: "prototype-pollution",
  title: "Prototype Pollution",
  owasp: null,
  detect: {
    kind: "taint",
    sinks: [{ kind: "computed-write", cwe: 1321, severity: "high" }],
    sanitizers: [],
  },
  explain: {
    why: "Input chooses the property names that are written, so a key such as __proto__ reaches the object every other object inherits from.",
    attack:
      'Sending {"__proto__": {"isAdmin": true}} makes every object in the process appear to have isAdmin set.',
    fix: "Reject the keys __proto__, constructor and prototype, or store user-chosen keys in a Map.",
    secureExample: 'if (key === "__proto__" || key === "constructor" || key === "prototype") continue;',
  },
};
