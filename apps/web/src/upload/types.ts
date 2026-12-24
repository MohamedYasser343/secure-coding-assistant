import type { SkippedFile } from "@sca/engine";

export interface Upload {
  /** Path to content, "/"-separated and relative to the project root. */
  files: Map<string, string>;
  skipped: SkippedFile[];
}
