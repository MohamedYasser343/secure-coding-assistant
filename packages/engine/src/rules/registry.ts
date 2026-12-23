import { sqlInjection } from "./sql-injection.ts";
import type { Rule } from "./types.ts";

export const RULES: Rule[] = [sqlInjection];
