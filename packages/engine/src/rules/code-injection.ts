import ts from "typescript";
import type { Rule, SinkSpec } from "./types.ts";

const code = (callee: string, args: number[], when?: SinkSpec["when"]): SinkSpec => ({
  kind: "call",
  callee,
  args,
  cwe: 94,
  severity: "critical",
  ...(when ? { when } : {}),
});

/** `fn.bind(...)` is a function, not a string of code. */
const notBound: SinkSpec["when"] = ({ node }) => {
  const first = node.arguments?.[0];
  return !(
    first &&
    ts.isCallExpression(first) &&
    ts.isPropertyAccessExpression(first.expression) &&
    first.expression.name.text === "bind"
  );
};

export const codeInjection: Rule = {
  id: "code-injection",
  title: "Code Injection",
  owasp: "A05:2025 Injection",
  detect: {
    kind: "taint",
    sinks: [
      code("global:eval", [0]),
      code("global:Function", [0, 1, 2, 3, 4, 5]),
      ...["runInContext", "runInNewContext", "runInThisContext", "compileFunction", "Script"].map((name) =>
        code(`vm:${name}`, [0]),
      ),
      code("global:setTimeout", [0], notBound),
      code("global:setInterval", [0], notBound),
    ],
    sanitizers: [],
  },
  explain: {
    why: "The input is compiled and run as program code, so whoever controls it controls the process.",
    attack: "Sending require('child_process').execSync('id') as an expression runs a command on the server.",
    fix: "Never evaluate input. Parse data with JSON.parse, and pick behaviour from a fixed table of functions.",
    secureExample: "const data = JSON.parse(body.expression);",
  },
};
