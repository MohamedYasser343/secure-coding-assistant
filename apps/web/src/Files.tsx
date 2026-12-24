import { memo, useState } from "react";

/** From this many files on, there is a box to filter them. */
const FILTER_FROM = 10;

interface RowProps {
  path: string;
  count: number;
  current: boolean;
  onOpen(path: string): void;
}

const Row = memo(function Row({ path, count, current, onOpen }: RowProps) {
  return (
    // rows out of view are not laid out, which keeps thousands of files quick
    <li className="[contain-intrinsic-size:auto_2rem] [content-visibility:auto]">
      <button type="button" className="row flex gap-2" aria-current={current} onClick={() => onOpen(path)}>
        <span data-path className="min-w-0 flex-1">
          {path}
        </span>
        {count > 0 && (
          <span className="text-xs text-(--dim)" title={`${count} finding(s)`}>
            {count}
            <span className="sr-only"> finding(s)</span>
          </span>
        )}
      </button>
    </li>
  );
});

interface Props {
  /** Sorted. */
  paths: readonly string[];
  counts: ReadonlyMap<string, number>;
  current: string | undefined;
  onOpen(path: string): void;
}

export const Files = memo(function Files({ paths, counts, current, onOpen }: Props) {
  const [filter, setFilter] = useState("");
  const wanted = paths.length >= FILTER_FROM ? filter.trim().toLowerCase() : "";
  const shown = wanted ? paths.filter((path) => path.toLowerCase().includes(wanted)) : paths;
  return (
    <div className="flex max-h-[40%] shrink-0 flex-col gap-1">
      <h2>Files</h2>
      {paths.length >= FILTER_FROM && (
        <input
          type="text"
          aria-label="Filter files"
          placeholder={`Filter ${paths.length} files`}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      <ul aria-label="Files" className="min-h-0 overflow-auto">
        {shown.map((path) => (
          <Row
            key={path}
            path={path}
            count={counts.get(path) ?? 0}
            current={path === current}
            onOpen={onOpen}
          />
        ))}
      </ul>
      {!shown.length && <p className="m-0 text-(--dim)">No file name matches.</p>}
    </div>
  );
});
