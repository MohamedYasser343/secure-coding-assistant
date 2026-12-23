import type { Finding, ScanResult } from "../types.ts";

/** Whether everything a finding was built from could be looked at. */
export const pathScanned = (finding: Finding, scanned: ReadonlySet<string>) =>
  scanned.has(finding.file) && finding.path.every((step) => scanned.has(step.file));

/**
 * Findings of `baseline` that are gone because the code changed: not merely suppressed, not through a
 * file that was deleted or could no longer be scanned, and not while the same file has a new finding of the
 * same rule, which may be the same sink written differently.
 */
export function resolvedSince(current: ScanResult, baseline: ScanResult): Finding[] {
  const present = new Set([...current.findings, ...current.suppressed].map((finding) => finding.fingerprint));
  const scanned = new Set(current.scannedFiles);
  const before = new Set(baseline.findings.map((finding) => finding.fingerprint));
  const place = (finding: Finding) => `${finding.ruleId}\0${finding.file}`;
  const fresh = new Set(current.findings.filter((f) => !before.has(f.fingerprint)).map(place));
  return baseline.findings.filter(
    (finding) =>
      !present.has(finding.fingerprint) && pathScanned(finding, scanned) && !fresh.has(place(finding)),
  );
}
