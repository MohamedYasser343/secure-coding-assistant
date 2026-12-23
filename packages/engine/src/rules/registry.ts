import { codeInjection } from "./code-injection.ts";
import { commandInjection } from "./command-injection.ts";
import { insecureDeserialization } from "./insecure-deserialization.ts";
import { openRedirect } from "./open-redirect.ts";
import { pathTraversal } from "./path-traversal.ts";
import { prototypePollution } from "./prototype-pollution.ts";
import { sqlInjection } from "./sql-injection.ts";
import { ssrf } from "./ssrf.ts";
import type { Rule } from "./types.ts";
import { xss } from "./xss.ts";

export const RULES: Rule[] = [
  sqlInjection,
  commandInjection,
  codeInjection,
  xss,
  openRedirect,
  pathTraversal,
  ssrf,
  insecureDeserialization,
  prototypePollution,
];
