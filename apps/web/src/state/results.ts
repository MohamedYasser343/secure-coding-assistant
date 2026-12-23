/**
 * What the screen shows, and what it is compared with. Without an imported report, the comparison is
 * with everything an explicit Scan has reported this session: live checks never add to it, so a fix
 * shows as resolved when it is typed and stays so.
 */
import type { Finding, ScanResult } from "@sca/engine";
import { resolvedSince } from "@sca/engine/baseline";

export interface Results {
  current?: ScanResult;
  /** Findings of explicit scans that are still there or were resolved. */
  known: Finding[];
  imported?: ScanResult;
  /** Files whose findings on screen may no longer match their code. */
  stale: ReadonlySet<string>;
}

export const EMPTY: Results = { known: [], stale: new Set() };

/** A file that is half typed: it keeps what was last known about it. */
const broken = (next: ScanResult) =>
  new Set(next.skipped.filter((s) => s.reason === "syntax error").map((s) => s.file));

const kept = (previous: ScanResult | undefined, files: ReadonlySet<string>) => ({
  findings: previous?.findings.filter((f) => files.has(f.file)) ?? [],
  suppressed: previous?.suppressed.filter((f) => files.has(f.file)) ?? [],
});

/** An explicit Scan. */
export function applyScan(results: Results, next: ScanResult): Results {
  const present = new Set(next.findings.map((f) => f.fingerprint));
  const scanned = new Set(next.scannedFiles);
  const resolvedNow = new Set(
    resolvedSince(next, { ...next, findings: results.known }).map((f) => f.fingerprint),
  );
  // what a new finding of the same rule replaced is forgotten: it was rewritten, not fixed
  const earlier = results.known.filter(
    (f) => !present.has(f.fingerprint) && (resolvedNow.has(f.fingerprint) || !scanned.has(f.file)),
  );
  return { ...results, current: next, known: [...next.findings, ...earlier], stale: new Set() };
}

/** A check made while typing: of the whole project, or of `file` alone. */
export function applyLive(results: Results, next: ScanResult, file?: string): Results {
  const previous = results.current;
  const unparsed = broken(next);
  if (!file || !previous) {
    const old = kept(previous, unparsed);
    const current = {
      ...next,
      findings: [...next.findings, ...old.findings],
      suppressed: [...next.suppressed, ...old.suppressed],
    };
    return { ...results, current, stale: new Set(old.findings.map((f) => f.file)) };
  }
  if (unparsed.has(file)) return { ...results, stale: new Set([...results.stale, file]) };
  const others = (finding: Finding) => finding.file !== file;
  const current: ScanResult = {
    ...previous,
    findings: [...previous.findings.filter(others), ...next.findings],
    suppressed: [...previous.suppressed.filter(others), ...next.suppressed],
    scannedFiles: [...new Set([...previous.scannedFiles, ...next.scannedFiles])],
    skipped: [
      ...previous.skipped.filter((s) => s.file !== file),
      ...next.skipped.filter((s) => s.file === file),
    ],
    durationMs: next.durationMs,
  };
  // an edit can change what is reported elsewhere, which this check did not look at
  const stale = new Set(previous.findings.filter(others).map((f) => f.file));
  return { ...results, current, stale };
}

export function importBaseline(results: Results, report: ScanResult): Results {
  return { ...results, imported: report };
}

export function resolved({ current, imported, known }: Results): Finding[] {
  if (!current) return [];
  return resolvedSince(current, imported ?? { ...current, findings: known });
}
