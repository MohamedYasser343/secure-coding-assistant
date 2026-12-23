import ts from "typescript";
import { unwrap } from "../project/origin.ts";
import type { Rule, SinkContext, SinkSpec } from "./types.ts";
import { fixedDestination } from "./url.ts";

/** `window.location = saved`, or a copy of it: putting the object back is not going to an address. */
const isLocationObject = ({ value, origins }: SinkContext) =>
  ts.isObjectLiteralExpression(unwrap(value)) ||
  /^global:(?:document\.)?location$/.test(origins.originOf(unwrap(value)) ?? "");

const base = {
  cwe: 601,
  severity: "medium",
  when: (context) => !isLocationObject(context) && !fixedDestination(context),
} satisfies Partial<SinkSpec>;

export const openRedirect: Rule = {
  id: "open-redirect",
  title: "Open Redirect",
  owasp: "A01:2025 Broken Access Control",
  detect: {
    kind: "taint",
    sinks: [
      { ...base, kind: "call", callee: "express:response.redirect", args: [0, 1] },
      { ...base, kind: "call", callee: "global:location.assign", args: [0] },
      { ...base, kind: "call", callee: "global:location.replace", args: [0] },
      { ...base, kind: "property-write", property: "href", object: "global:location" },
      { ...base, kind: "property-write", property: "location", object: "global" },
      { ...base, kind: "property-write", property: "location", object: "global:document" },
    ],
    sanitizers: [],
  },
  explain: {
    why: "The destination comes from the input, so a link to your site can send the visitor anywhere.",
    attack:
      "A login link with ?next=https://evil.example/login lands the user on a copy of your sign-in page after they sign in.",
    fix: "Parse the destination against your own origin and redirect only if the origin is unchanged, or check its host against an allowlist. Checking the leading slashes of the text is easy to get past.",
    secureExample:
      'const url = new URL(next, ORIGIN);\nres.redirect(url.origin === ORIGIN ? url.href : "/");',
  },
};
