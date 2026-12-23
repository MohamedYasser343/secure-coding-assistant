import { codeInjection } from "./code-injection.ts";
import { commandInjection } from "./command-injection.ts";
import { openRedirect } from "./open-redirect.ts";
import { sqlInjection } from "./sql-injection.ts";
import type { Rule } from "./types.ts";
import { xss } from "./xss.ts";

export const RULES: Rule[] = [sqlInjection, commandInjection, codeInjection, xss, openRedirect];
