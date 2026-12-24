import { DEFAULT_LIMITS } from "./config.ts";
import { createCollector } from "./findings/collector.ts";
import { patternScanner } from "./findings/patterns.ts";
import { suppress } from "./findings/suppress.ts";
import { walkedFor } from "./project/importers.ts";
import { createProject } from "./project/virtual.ts";
import { RULES } from "./rules/registry.ts";
import { createContext } from "./taint/context.ts";
import { createInterpreter } from "./taint/interpret.ts";
import type { AnalyzeOptions, ScanResult, SourceFile } from "./types.ts";

export { DEFAULT_LIMITS } from "./config.ts";
export { resolvedSince } from "./findings/baseline.ts";
export { createParseCache, type ParseCache } from "./project/virtual.ts";
export type * from "./types.ts";

export function analyze(files: SourceFile[], options: AnalyzeOptions = {}): ScanResult {
  const started = Date.now();
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const project = createProject(files, limits, options.language, options.cache);
  const collector = createCollector();
  const context = createContext(project, RULES, limits, collector);
  const skipped = [...project.skipped];
  const scannedFiles: string[] = [];
  const scanPatterns = patternScanner(RULES, context.origins, collector);
  const interpreter = createInterpreter(context);
  const { focus } = options;
  const focused = focus === undefined ? undefined : project.sources.find((s) => s.fileName === `/${focus}`);
  // a focus that is not among the sources was skipped: there is nothing to say about it
  const walked = focus === undefined ? undefined : focused ? walkedFor(project, focused) : new Set<unknown>();
  for (const source of project.sources) {
    const file = source.fileName.slice(1);
    if (options.timeoutMs !== undefined && Date.now() - started >= options.timeoutMs) {
      skipped.push({ file, reason: "time limit reached" });
      continue;
    }
    try {
      scanPatterns(source);
      if (walked && !walked.has(source)) continue;
      interpreter.analyzeFile(source);
      if (focus === undefined || file === focus) scannedFiles.push(file);
    } catch (error) {
      skipped.push({ file, reason: `analysis failed: ${error instanceof Error ? error.message : error}` });
    }
  }
  const found = collector.findings();
  const reported = focus === undefined ? found : found.filter((f) => f.file === focus);
  const { unknownRules, ...sorted } = suppress(reported, project.sources);
  skipped.push(...unknownRules);
  return {
    version: 1,
    ...sorted,
    skipped,
    scannedFiles,
    durationMs: Date.now() - started,
  };
}
