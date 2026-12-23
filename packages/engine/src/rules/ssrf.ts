import ts from "typescript";
import type { Rule, SinkContext, SinkSpec } from "./types.ts";
import { fixedDestination } from "./url.ts";

/** `axios({ url, data })`: a fixed `url` leaves input nowhere to choose from. */
const chosenByInput = (context: SinkContext) => {
  const value = context.value;
  if (!ts.isObjectLiteralExpression(value)) return !fixedDestination(context, true);
  const address = value.properties.find(
    (property) => ts.isPropertyAssignment(property) && property.name.getText() === "url",
  ) as ts.PropertyAssignment | undefined;
  if (!address) return true;
  const { initializer } = address;
  return !ts.isStringLiteralLike(initializer) && !fixedDestination({ ...context, value: initializer }, true);
};

const request = (callee: string): SinkSpec => ({
  kind: "call",
  callee,
  args: [0],
  pick: ["url", "uri", "host", "hostname", "baseURL"],
  cwe: 918,
  severity: "high",
  when: chosenByInput,
});

const VERBS = ["get", "post", "put", "patch", "delete", "head", "options", "request"];

export const ssrf: Rule = {
  id: "ssrf",
  title: "Server-Side Request Forgery (SSRF)",
  owasp: "A01:2025 Broken Access Control",
  detect: {
    kind: "taint",
    sinks: [
      "global:fetch",
      "node-fetch:default",
      "axios:default",
      "got:default",
      ...VERBS.flatMap((verb) => [`axios:${verb}`, `axios:create.${verb}`, `got:${verb}`]),
      "http:get",
      "http:request",
      "https:get",
      "https:request",
    ].map(request),
    sanitizers: [],
  },
  explain: {
    why: "The server requests an address chosen by the input, so it can be aimed at services only the server can reach.",
    attack:
      "Sending http://169.254.169.254/latest/meta-data/ as the address returns cloud credentials from inside the network.",
    fix: "Parse the address and check its protocol and host against an allowlist, or build it from a fixed host and pass input only as an encoded path segment.",
    secureExample:
      'const url = new URL(input);\nif (url.protocol !== "https:" || !HOSTS.includes(url.hostname)) throw new Error("blocked");',
  },
};
