import type { Finding, ScanResult, Severity } from "@sca/engine";
import { useState } from "react";

export const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];

interface Props {
  result: ScanResult | undefined;
  resolved: Finding[];
  stale: ReadonlySet<string>;
  selected: string | undefined;
  onSelect(finding: Finding): void;
}

function Item({
  finding,
  note,
  selected,
  onSelect,
}: Pick<Props, "selected" | "onSelect"> & { finding: Finding; note?: string }) {
  return (
    <li>
      <button
        type="button"
        className="row"
        aria-current={selected === finding.fingerprint}
        onClick={() => onSelect(finding)}
      >
        <span className={`severity ${finding.severity}`}>{finding.severity}</span> {finding.title}
        <span className="block text-xs text-(--dim)">
          {finding.file}:{finding.line} · {finding.confidence} confidence
          {note ? ` · ${note}` : ""}
        </span>
      </button>
    </li>
  );
}

export function List({ result, resolved, stale, selected, onSelect }: Props) {
  const [hidden, setHidden] = useState<ReadonlySet<Severity>>(new Set());
  const [type, setType] = useState("");
  if (!result) return <p className="text-(--dim)">Press Scan to check the code.</p>;

  const types = [...new Map(result.findings.map((f) => [f.ruleId, f.title]))];
  const shownType = types.some(([id]) => id === type) ? type : "";
  const shown = result.findings
    .filter((f) => !hidden.has(f.severity) && (!shownType || f.ruleId === shownType))
    .sort(
      (a, b) =>
        SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
        a.file.localeCompare(b.file) ||
        a.line - b.line,
    );
  const toggle = (severity: Severity) => {
    const next = new Set(hidden);
    if (!next.delete(severity)) next.add(severity);
    setHidden(next);
  };
  const item = { selected, onSelect };

  return (
    <div className="flex flex-col gap-3">
      <p role="status">
        {result.findings.length} finding(s) in {result.scannedFiles.length} scanned file(s)
      </p>
      {result.findings.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {SEVERITIES.map((severity) => (
            <button
              key={severity}
              type="button"
              className={`button severity ${severity}`}
              aria-pressed={!hidden.has(severity)}
              onClick={() => toggle(severity)}
            >
              {severity} {result.findings.filter((f) => f.severity === severity).length}
            </button>
          ))}
          <select aria-label="Type" value={shownType} onChange={(e) => setType(e.target.value)}>
            <option value="">All types</option>
            {types.map(([id, title]) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        </div>
      )}
      <ul aria-label="Findings">
        {shown.map((finding) => (
          <Item
            key={finding.fingerprint}
            finding={finding}
            {...item}
            {...(stale.has(finding.file) ? { note: "may be out of date, press Scan" } : {})}
          />
        ))}
      </ul>
      {result.findings.length === 0 && (
        <p className="text-(--dim)">
          No findings. Libraries are recognised by their import or require; a snippet without it gives no
          findings.
        </p>
      )}
      {resolved.length > 0 && (
        <details open>
          <summary className="cursor-pointer text-(--ok)">Resolved ({resolved.length})</summary>
          <ul aria-label="Resolved">
            {resolved.map((finding) => (
              <Item key={finding.fingerprint} finding={finding} {...item} />
            ))}
          </ul>
        </details>
      )}
      {result.suppressed.length > 0 && (
        <details>
          <summary className="cursor-pointer">Suppressed ({result.suppressed.length})</summary>
          <ul aria-label="Suppressed">
            {result.suppressed.map((finding) => (
              <Item key={finding.fingerprint} finding={finding} note={finding.reason} {...item} />
            ))}
          </ul>
        </details>
      )}
      {result.skipped.length > 0 && (
        <details open={result.findings.length === 0}>
          <summary className="cursor-pointer">Skipped files ({result.skipped.length})</summary>
          <ul aria-label="Skipped" className="text-xs text-(--dim)">
            {result.skipped.map((file) => (
              <li key={`${file.file}\0${file.reason}`} className="break-all">
                {file.file}: {file.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
