import { parseArgs } from "node:util";
import { analyze, type ScanResult, type Severity } from "@sca/engine";
import { toHtml, toJson } from "@sca/report";
import { readProject } from "./read-files.ts";

const USAGE = "usage: sca scan <dir> [--format text|json|html] [--fail-on critical|high|medium|low]";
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
  lines.push(
    `${result.findings.length} finding(s), ${result.scannedFiles.length} file(s) scanned, ${result.skipped.length} skipped`,
  );
  return `${printable(lines.join("\n"))}\n`;
}

async function main(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      format: { type: "string", default: "text" },
      "fail-on": { type: "string", default: "high" },
    },
  });
  const [command, directory, ...extra] = positionals;
  const format = FORMATS[values.format];
  const threshold = SEVERITIES.indexOf(values["fail-on"] as Severity);
  if (command !== "scan" || !directory || extra.length || !format || threshold < 0) throw new Error(USAGE);

  const { files, skipped } = await readProject(directory);
  const result = analyze(files);
  result.skipped.push(...skipped);
  process.stdout.write(format(result));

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
