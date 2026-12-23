import { DEFAULT_LIMITS } from "./config.ts";
import { createCollector } from "./findings/collector.ts";
import { patternScanner } from "./findings/patterns.ts";
import { suppress } from "./findings/suppress.ts";
import { createProject } from "./project/virtual.ts";
import { RULES } from "./rules/registry.ts";
import { createContext } from "./taint/context.ts";
import { createInterpreter } from "./taint/interpret.ts";
import type { AnalyzeOptions, ScanResult, SourceFile } from "./types.ts";

export { DEFAULT_LIMITS } from "./config.ts";
export { resolvedSince } from "./findings/baseline.ts";
export type * from "./types.ts";

export function analyze(files: SourceFile[], options: AnalyzeOptions = {}): ScanResult {
  const started = Date.now();
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const project = createProject(files, limits, options.language);
  const collector = createCollector();
  const context = createContext(project, RULES, limits, collector);
  const skipped = [...project.skipped];
  const scannedFiles: string[] = [];
  const scanPatterns = patternScanner(RULES, context.origins, collector);
  const interpreter = createInterpreter(context);
  for (const source of project.sources) {
    const file = source.fileName.slice(1);
    if (options.timeoutMs !== undefined && Date.now() - started >= options.timeoutMs) {
      skipped.push({ file, reason: "time limit reached" });
      continue;
    }
    try {
      scanPatterns(source);
      interpreter.analyzeFile(source);
      scannedFiles.push(file);
    } catch (error) {
      skipped.push({ file, reason: `analysis failed: ${error instanceof Error ? error.message : error}` });
    }
  }
  return {
    version: 1,
    ...suppress(collector.findings(), project.sources),
    skipped,
    scannedFiles,
    durationMs: Date.now() - started,
  };
}
