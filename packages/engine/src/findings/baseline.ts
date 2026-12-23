import type { Finding, ScanResult } from "../types.ts";

/**
 * Findings of `baseline` that are gone because the code changed: not merely suppressed, and not in a
 * file that was deleted or could no longer be scanned.
 */
export function resolvedSince(current: ScanResult, baseline: ScanResult): Finding[] {
  const present = new Set([...current.findings, ...current.suppressed].map((finding) => finding.fingerprint));
  const scanned = new Set(current.scannedFiles);
  return baseline.findings.filter(
    (finding) => !present.has(finding.fingerprint) && scanned.has(finding.file),
  );
}
