import { stat } from "node:fs/promises";
import { parseArgs } from "node:util";
import { analyze, type ScanResult, type Severity } from "@sca/engine";
import { toHtml, toJson } from "@sca/report";
import pkg from "../package.json" with { type: "json" };
import { readProject } from "./read-files.ts";

const USAGE = `usage: sca scan <dir> [--format text|json|html] [--fail-on critical|high|medium|low]

  --format    how the report is written (default: text)
  --fail-on   lowest severity that fails the run (default: high)
  -h, --help  print this help
  --version   print the version

Exit codes:
  0  nothing at or above --fail-on (low-confidence findings never fail)
  1  found something
  2  usage or read error, or no file could be scanned`;
const SEVERITIES: Severity[] = ["low", "medium", "high", "critical"];
const FORMATS: Record<string, (result: ScanResult) => string> = { text: toText, json: toJson, html: toHtml };

/** Analysed code must not be able to drive the terminal. */
const printable = (text: string) => text.replace(/[^\P{Cc}\n\t]/gu, "?");
/** A file name or a quoted line must not be able to start a line of the report. */
const oneLine = (text: string) => text.replace(/[^\P{Cc}\t]/gu, "?");

function toText(result: ScanResult): string {
  const lines = result.findings.flatMap((finding) => [
    `${finding.severity.padEnd(8)}  ${finding.ruleId}  ${oneLine(finding.file)}:${finding.line}:${finding.column}  (${finding.confidence} confidence)`,
    ...finding.path.map((step) => `    ${oneLine(step.file)}:${step.line}  ${oneLine(step.text)}`),
    `    fix: ${finding.explain.fix}`,
    ...(finding.note ? [`    note: ${finding.note}`] : []),
    "",
  ]);
  lines.push(
    ...result.suppressed.map(
      (f) => `suppressed ${f.ruleId} ${oneLine(f.file)}:${f.line}: ${oneLine(f.reason)}`,
    ),
  );
  lines.push(...result.skipped.map((file) => `skipped ${oneLine(file.file)}: ${oneLine(file.reason)}`));
  // a scanned file can be listed too, for a warning about it
  const scanned = new Set(result.scannedFiles);
  const unscanned = result.skipped.filter((s) => !scanned.has(s.file)).length;
  lines.push(
    `${result.findings.length} finding(s), ${result.scannedFiles.length} file(s) scanned, ${unscanned} skipped`,
  );
  return `${printable(lines.join("\n"))}\n`;
}

function readArgs(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: {
        format: { type: "string", default: "text" },
        "fail-on": { type: "string", default: "high" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean" },
      },
    });
  } catch (error) {
    // Node's message goes on to explain how to pass a file name that starts with a dash
    const [short] = (error as Error).message.split(/\n|\. To specify/);
    throw new Error(`${oneLine(short!)}\n${USAGE}`);
  }
}

async function main(args: string[]): Promise<number> {
  const { values, positionals } = readArgs(args);
  if (values.help || values.version) {
    process.stdout.write(`${values.help ? USAGE : pkg.version}\n`);
    return 0;
  }
  const [command, directory, ...extra] = positionals;
  const format = FORMATS[values.format];
  const threshold = SEVERITIES.indexOf(values["fail-on"] as Severity);
  if (command !== "scan" || !directory || extra.length || !format || threshold < 0) throw new Error(USAGE);
  if (!(await stat(directory)).isDirectory()) throw new Error(`not a directory: ${oneLine(directory)}`);

  const { files, skipped } = await readProject(directory);
  const result = analyze(files);
  result.skipped.push(...skipped);
  process.stdout.write(format(result));
  if (!result.scannedFiles.length) {
    process.stderr.write("sca: no JavaScript or TypeScript file could be scanned\n");
    return 2;
  }

  const failing = result.findings.some(
    (finding) => finding.confidence !== "low" && SEVERITIES.indexOf(finding.severity) >= threshold,
  );
  return failing ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    process.stderr.write(`sca: ${printable(error instanceof Error ? error.message : String(error))}\n`);
    process.exitCode = 2;
  },
);
