import type { Finding, ScanResult, Severity } from "@sca/engine";
import { useState } from "react";
import { arrange, type Least, NO_FILTERS, nothingScanned, SEVERITIES } from "./view.ts";

interface Props {
  result: ScanResult | undefined;
  resolved: Finding[];
  scanning: boolean;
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

export function List({ result, resolved, scanning, stale, selected, onSelect }: Props) {
  const [filters, setFilters] = useState(NO_FILTERS);
  if (!result)
    return <p className="text-(--dim)">{scanning ? "Scanning…" : "Press Scan to check the code."}</p>;

  const types = [...new Map(result.findings.map((f) => [f.ruleId, f.title]))];
  const type = types.some(([id]) => id === filters.type) ? filters.type : "";
  const { hidden, confidence } = filters;
  const shown = arrange(result.findings, { hidden, type, confidence });
  const toggle = (severity: Severity) => {
    const next = new Set(hidden);
    if (!next.delete(severity)) next.add(severity);
    setFilters({ ...filters, hidden: next });
  };
  const unchecked = nothingScanned(result);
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
          <select
            aria-label="Type"
            className="max-w-full"
            value={type}
            onChange={(e) => setFilters({ ...filters, type: e.target.value })}
          >
            <option value="">All types</option>
            {types.map(([id, title]) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
          <select
            aria-label="Confidence"
            value={confidence}
            onChange={(e) => setFilters({ ...filters, confidence: e.target.value as Least })}
          >
            <option value="all">All confidence</option>
            <option value="medium">Medium and high</option>
            <option value="high">High</option>
          </select>
        </div>
      )}
      {result.findings.length > 0 && shown.length === 0 && (
        <div className="flex flex-col items-start gap-1">
          <p className="m-0 text-(--dim)">All findings are hidden by the filters.</p>
          <button type="button" className="button" onClick={() => setFilters(NO_FILTERS)}>
            Clear filters
          </button>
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
      {unchecked && (
        <div className="text-(--dim)">
          <p className="m-0">No file was scanned.</p>
          <ul className="text-xs break-all">
            {unchecked.reasons.slice(0, 5).map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          {unchecked.reasons.length > 5 && <p className="m-0 text-xs">More under Skipped files.</p>}
          {unchecked.language && <p className="m-0">Change Language to scan them.</p>}
        </div>
      )}
      {!unchecked && result.findings.length === 0 && (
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
        <details open={!unchecked && result.findings.length === 0}>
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
