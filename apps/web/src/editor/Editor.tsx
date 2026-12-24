import type { Finding } from "@sca/engine";
import { useEffect, useRef } from "react";
import { monaco } from "./monaco.ts";

/** Where to put the cursor; a new object each time, so that the same place can be asked for twice. */
export interface Reveal {
  file: string;
  line: number;
  column: number;
}

interface Props {
  /** Models belong to one opened project and are dropped with it. */
  project: number;
  /** Counts replacements of the files from outside; typing does not change it. */
  revision: number;
  files: ReadonlyMap<string, string>;
  file: string | undefined;
  findings: Finding[];
  reveal: Reveal | undefined;
  theme: "dark" | "light";
  onChange(file: string, content: string): void;
}

const languageOf = (path: string) =>
  /\.(?:tsx?|[cm]ts)$/i.test(path) ? "typescript" : /\.json$/i.test(path) ? "plaintext" : "javascript";

const uriOf = (project: number, path: string) =>
  monaco.Uri.from({ scheme: "file", path: `/${project}/${path}` });

export function Editor({ project, revision, files, file, findings, reveal, theme, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<ReturnType<typeof monaco.editor.create>>(undefined);
  const changed = useRef(onChange);
  changed.current = onChange;
  const latest = useRef(files);
  latest.current = files;

  useEffect(() => {
    const created = monaco.editor.create(host.current!, {
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      model: null,
      ariaLabel: "Code editor. Press Control+M to move focus with Tab.",
    });
    editor.current = created;
    return () => created.dispose();
  }, []);

  useEffect(() => monaco.editor.setTheme(theme === "dark" ? "vs-dark" : "vs"), [theme]);

  useEffect(
    () => () => {
      for (const model of monaco.editor.getModels())
        if (model.uri.path.startsWith(`/${project}/`)) model.dispose();
    },
    [project],
  );

  // Never on typing: the state lags behind the model, and writing it back would undo the last keys.
  useEffect(() => {
    // files that are gone take their models along; files that were replaced get the new text
    const prefix = `/${project}/`;
    for (const model of monaco.editor.getModels()) {
      if (!model.uri.path.startsWith(prefix)) continue;
      const content = latest.current.get(model.uri.path.slice(prefix.length));
      if (content === undefined) model.dispose();
      else if (model.getValue() !== content) model.setValue(content);
    }
  }, [project, revision]);

  useEffect(() => {
    const content = file === undefined ? undefined : latest.current.get(file);
    if (file === undefined || content === undefined) {
      editor.current!.setModel(null);
      return;
    }
    let model = monaco.editor.getModel(uriOf(project, file));
    if (!model) {
      const created = monaco.editor.createModel(content, languageOf(file), uriOf(project, file));
      // a flush is the app writing the file in, not the user editing it
      created.onDidChangeContent(({ isFlush }) => isFlush || changed.current(file, created.getValue()));
      model = created;
    }
    editor.current!.setModel(model);
  }, [project, revision, file]);

  useEffect(() => {
    const model = file === undefined ? null : monaco.editor.getModel(uriOf(project, file));
    if (!model) return;
    monaco.editor.setModelMarkers(
      model,
      "sca",
      findings
        .filter((finding) => finding.file === file)
        .map((finding) => ({
          startLineNumber: finding.line,
          startColumn: finding.column,
          endLineNumber: finding.endLine,
          endColumn: finding.endColumn,
          message: `${finding.severity}: ${finding.title}`,
          severity:
            finding.severity === "low"
              ? monaco.MarkerSeverity.Info
              : finding.severity === "medium"
                ? monaco.MarkerSeverity.Warning
                : monaco.MarkerSeverity.Error,
        })),
    );
  }, [project, file, findings]);

  useEffect(() => {
    if (!reveal || reveal.file !== file) return;
    const position = { lineNumber: reveal.line, column: reveal.column };
    editor.current!.setPosition(position);
    editor.current!.revealPositionInCenter(position);
  }, [reveal, file]);

  return <div ref={host} className="h-full min-h-0" data-testid="editor" />;
}
