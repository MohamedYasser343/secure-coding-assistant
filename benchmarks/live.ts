/**
 * How long a live check of one edited file takes: `node benchmarks/live.ts <project dir>...`.
 * Times `analyze` alone, with the parse cache the worker keeps, over every file of each project.
 */
import { readProject } from "../apps/cli/src/read-files.ts";
import { analyze, createParseCache, DEFAULT_LIMITS } from "../packages/engine/src/index.ts";
import { createProject } from "../packages/engine/src/project/virtual.ts";

const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

for (const directory of process.argv.slice(2)) {
  const { files } = await readProject(directory);
  const cache = createParseCache();
  analyze(files, { cache }); // warm up
  let started = performance.now();
  const { scannedFiles } = analyze(files);
  const full = performance.now() - started;
  started = performance.now();
  createProject(files, DEFAULT_LIMITS);
  const program = performance.now() - started;
  const times = scannedFiles.map((focus) => {
    started = performance.now();
    analyze(files, { focus, cache });
    return { focus, ms: performance.now() - started };
  });
  times.sort((a, b) => a.ms - b.ms);
  const at = (share: number) => times[Math.floor((times.length - 1) * share)]!;
  const slow = times.filter((t) => t.ms > 500).length;
  console.log(
    `${directory}: ${scannedFiles.length} files, full ${seconds(full)} (building the program ${seconds(program)}); live median ${seconds(at(0.5).ms)}, ` +
      `95th ${seconds(at(0.95).ms)}, worst ${seconds(at(1).ms)} (${at(1).focus}), over 0.5 s: ${slow}`,
  );
}
