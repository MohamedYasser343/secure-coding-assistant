import type { RuleId } from "../types.ts";

/** Stable across line shifts: it names the sink by rule, place and text, not by line number. */
export function fingerprint(
  ruleId: RuleId,
  file: string,
  enclosingName: string,
  sinkText: string,
  occurrence: number,
): string {
  const input = [ruleId, file, enclosingName, sinkText.replace(/\s+/g, " "), occurrence].join("\0");
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) hash = Math.imul(hash ^ input.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
}
