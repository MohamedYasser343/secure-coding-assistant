/**
 * How long a live check of one edited file takes: `node benchmarks/live.ts <project dir>...`.
 * Times `analyze` alone, as the worker runs it, over every file of each project.
 */
import { readProject } from "../apps/cli/src/read-files.ts";
import { analyze } from "../packages/engine/src/index.ts";

const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

for (const directory of process.argv.slice(2)) {
  const { files } = await readProject(directory);
  analyze(files); // warm up
  let started = performance.now();
  const { scannedFiles } = analyze(files);
  const full = performance.now() - started;
  const times = scannedFiles.map((focus) => {
    started = performance.now();
    analyze(files, { focus });
    return { focus, ms: performance.now() - started };
  });
  times.sort((a, b) => a.ms - b.ms);
  const at = (share: number) => times[Math.floor((times.length - 1) * share)]!;
  const slow = times.filter((t) => t.ms > 500).length;
  console.log(
    `${directory}: ${scannedFiles.length} files, full ${seconds(full)}; live median ${seconds(at(0.5).ms)}, ` +
      `95th ${seconds(at(0.95).ms)}, worst ${seconds(at(1).ms)} (${at(1).focus}), over 0.5 s: ${slow}`,
  );
}
