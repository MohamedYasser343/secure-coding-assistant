/** The open project: its files and findings, the code, and the chosen finding. */
import type { Finding, PathStep } from "@sca/engine";
import { useMemo } from "react";
import { Editor, type Reveal } from "./editor/Editor.tsx";
import { Files } from "./Files.tsx";
import { Detail } from "./findings/Detail.tsx";
import { List } from "./findings/List.tsx";
import type { Project } from "./state/project.ts";
import { type Results, resolved } from "./state/results.ts";
import type { Theme } from "./ui/theme.ts";

const TABS = ["findings", "code", "detail"] as const;
export type Tab = (typeof TABS)[number];

interface Props {
  hidden: boolean;
  project: Project & { id: number; revision: number; paths: string[] };
  results: Results;
  /** The contents the findings on screen were made from. */
  seen: Project["files"];
  outdated: boolean;
  scanning: boolean;
  file: string | undefined;
  reveal: Reveal | undefined;
  selected: string | undefined;
  /** The pane shown when there is room for one only. */
  tab: Tab;
  theme: Theme;
  onTab(tab: Tab): void;
  onOpenFile(path: string): void;
  onSelect(finding: Finding): void;
  onStep(step: PathStep): void;
  onEdit(file: string, content: string): void;
}

export function Workspace(props: Props) {
  const { project, results, seen, file, selected, tab } = props;
  const gone = resolved(results);
  const finding = [
    ...(results.current?.findings ?? []),
    ...gone,
    ...(results.current?.suppressed ?? []),
  ].find((f) => f.fingerprint === selected);
  const counts = useMemo(() => {
    const byFile = new Map<string, number>();
    for (const f of results.current?.findings ?? []) byFile.set(f.file, (byFile.get(f.file) ?? 0) + 1);
    return byFile;
  }, [results.current]);
  const pane = (name: Tab) =>
    `${tab === name ? "flex" : "hidden"} min-h-0 min-w-0 flex-col min-[1200px]:flex`;

  return (
    <main className={props.hidden ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
      <nav className="flex gap-1 border-b border-(--line) p-1 min-[1200px]:hidden" aria-label="Panes">
        {TABS.map((name) => (
          <button
            key={name}
            type="button"
            className="row text-center capitalize"
            aria-current={tab === name}
            onClick={() => props.onTab(name)}
          >
            {name}
          </button>
        ))}
      </nav>
      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-1 min-[1200px]:grid-cols-[18rem_minmax(0,1fr)_26rem]">
        <section
          aria-label="Files and findings"
          className={`${pane("findings")} gap-3 overflow-auto border-r border-(--line) bg-(--panel) p-3`}
        >
          <Files
            key={`files-${project.id}`}
            paths={project.paths}
            counts={counts}
            current={file}
            onOpen={props.onOpenFile}
          />
          {props.outdated && (
            <p className="high m-0">
              The code changed since the last full check; other results may be out of date. Press Scan.
            </p>
          )}
          <List
            key={project.id}
            result={results.current}
            resolved={gone}
            scanning={props.scanning}
            stale={results.stale}
            selected={selected}
            onSelect={props.onSelect}
          />
        </section>
        <section aria-label="Code" className={pane("code")}>
          <p className="m-0 border-b border-(--line) px-3 py-1 text-xs break-all text-(--dim)">{file}</p>
          <div className="min-h-0 flex-1">
            <Editor
              project={project.id}
              revision={project.revision}
              files={project.files}
              file={file}
              findings={results.current?.findings ?? []}
              reveal={props.reveal}
              theme={props.theme}
              onChange={props.onEdit}
            />
          </div>
        </section>
        <section
          aria-label="Finding detail"
          className={`${pane("detail")} overflow-auto border-l border-(--line) bg-(--panel) p-3`}
        >
          {finding ? (
            <Detail
              key={finding.fingerprint}
              finding={finding}
              content={project.files.get(finding.file)}
              resolved={gone.includes(finding)}
              stale={
                results.stale.has(finding.file) || seen.get(finding.file) !== project.files.get(finding.file)
              }
              onStep={props.onStep}
            />
          ) : (
            <p className="text-(--dim)">Choose a finding to see how the data gets there and how to fix it.</p>
          )}
        </section>
      </div>
    </main>
  );
}
