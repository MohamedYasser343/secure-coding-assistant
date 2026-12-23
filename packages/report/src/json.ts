import type { ScanResult } from "@sca/engine";

export function toJson(result: ScanResult): string {
  return `${JSON.stringify(result, null, 2)}\n`;
}

export function parseJson(text: string): ScanResult {
  let data: Partial<ScanResult> | undefined;
  try {
    data = JSON.parse(text);
  } catch {
    // reported below, like any other wrong shape
  }
  const lists = [data?.findings, data?.suppressed, data?.skipped, data?.scannedFiles];
  if (data?.version !== 1 || !lists.every(Array.isArray)) throw new Error("not a scan report");
  return data as ScanResult;
}
