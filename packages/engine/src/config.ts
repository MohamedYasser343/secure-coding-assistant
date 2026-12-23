import type { Limits } from "./types.ts";

export const DEFAULT_LIMITS: Limits = {
  maxFiles: 3000,
  maxFileBytes: 1024 * 1024,
  callDepth: 6,
  maxPathSteps: 30,
};
