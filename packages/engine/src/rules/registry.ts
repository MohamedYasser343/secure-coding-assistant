import { codeInjection } from "./code-injection.ts";
import { commandInjection } from "./command-injection.ts";
import { sqlInjection } from "./sql-injection.ts";
import type { Rule } from "./types.ts";

export const RULES: Rule[] = [sqlInjection, commandInjection, codeInjection];
