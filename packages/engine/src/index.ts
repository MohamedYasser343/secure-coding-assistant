import { DEFAULT_LIMITS } from "./config.ts";
import { createProject } from "./project/virtual.ts";
import type { AnalyzeOptions, ScanResult, SourceFile } from "./types.ts";

export { DEFAULT_LIMITS } from "./config.ts";
export type * from "./types.ts";

export function analyze(files: SourceFile[], options: AnalyzeOptions = {}): ScanResult {
  const started = Date.now();
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const project = createProject(files, limits, options.language);
  return {
    version: 1,
    findings: [],
    suppressed: [],
    skipped: project.skipped,
    scannedFiles: project.sources.map((source) => source.fileName.slice(1)),
    durationMs: Date.now() - started,
  };
}
