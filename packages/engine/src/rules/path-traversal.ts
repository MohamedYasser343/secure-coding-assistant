import ts from "typescript";
import type { Rule, SinkContext, SinkSpec } from "./types.ts";

const base = { cwe: 22, severity: "high" } as const;

const FILE_CALLS = [
  "readFile",
  "writeFile",
  "appendFile",
  "unlink",
  "readdir",
  "createReadStream",
  "createWriteStream",
  "open",
  "rm",
  "rmdir",
];
/** Both of their first two arguments are paths. */
const TWO_PATH_CALLS = ["copyFile", "rename"];

/** `res.sendFile(name, { root })` refuses paths that leave the root. */
const noRoot = (context: SinkContext) =>
  !context.arguments.some(
    (argument) =>
      ts.isObjectLiteralExpression(argument) &&
      argument.properties.some((property) => property.name?.getText() === "root"),
  );

export const pathTraversal: Rule = {
  id: "path-traversal",
  title: "Path Traversal",
  owasp: "A01:2025 Broken Access Control",
  detect: {
    kind: "taint",
    sinks: [
      ...FILE_CALLS.flatMap((name) => [name, `${name}Sync`]).map(
        (name): SinkSpec => ({ ...base, kind: "call", callee: `fs:${name}`, args: [0] }),
      ),
      ...TWO_PATH_CALLS.flatMap((name) => [name, `${name}Sync`]).map(
        (name): SinkSpec => ({ ...base, kind: "call", callee: `fs:${name}`, args: [0, 1] }),
      ),
      { ...base, kind: "call", callee: "express:response.sendFile", args: [0], when: noRoot },
      { ...base, kind: "call", callee: "express:response.download", args: [0] },
    ],
    sanitizers: ["path:basename"],
  },
  explain: {
    why: "A file name from the input can contain ../, which walks out of the folder the code meant to use.",
    attack:
      "Requesting ?name=../../../../etc/passwd reads a system file; the same trick on a write replaces one.",
    fix: "Resolve the full path and check that it still starts with the allowed folder plus a separator, or keep only the file name with path.basename.",
    secureExample:
      "const file = path.resolve(ROOT, name);\nif (!file.startsWith(ROOT + path.sep)) return res.status(400).end();",
  },
};
