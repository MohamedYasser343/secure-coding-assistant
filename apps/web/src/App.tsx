import type { AnalyzeOptions, Finding, ScanResult } from "@sca/engine";
import { CODE } from "@sca/engine/files";
import { parseJson, toHtml, toJson } from "@sca/report";
import { useEffect, useRef, useState } from "react";
import { Editor, type Reveal } from "./editor/Editor.tsx";
import type { Example } from "./examples.ts";
import { Detail } from "./findings/Detail.tsx";
import { List } from "./findings/List.tsx";
import { Start } from "./Start.tsx";
import { type Project, toSources } from "./state/project.ts";
import { applyLive, applyScan, EMPTY, importBaseline, type Results, resolved } from "./state/results.ts";
import { Pickers } from "./upload/Pickers.tsx";
import type { Upload } from "./upload/types.ts";
import { createScanner } from "./worker/client.ts";

const scanner = createScanner(
  () => new Worker(new URL("./worker/engine.worker.ts", import.meta.url), { type: "module" }),
);

type Language = NonNullable<AnalyzeOptions["language"]>;
interface Opened extends Project {
  id: number;
  revision: number;
  example?: Example;
}

const MAX_REPORT_BYTES = 20 * 1024 * 1024;
const TABS = ["findings", "code", "detail"] as const;
/** How long typing has to stop before the code is checked. */
const TYPING_PAUSE_MS = 400;
/** Up to this long a full scan, a live check is a full scan; beyond it, only the edited file. */
const LIVE_FULL_MS = 500;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function download(name: string, type: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function App() {
  const [project, setProject] = useState<Opened>();
  const [starting, setStarting] = useState(true);
  const [results, setResults] = useState<Results>(EMPTY);
  const [file, setFile] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [reveal, setReveal] = useState<Reveal>();
  const [language, setLanguage] = useState<Language>("auto");
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [tab, setTab] = useState<(typeof TABS)[number]>("findings");
  const [busy, setBusy] = useState(0);
  /** What the results on screen were computed from. */
  const [checked, setChecked] = useState<{ files: Project["files"]; language: Language }>();
  const [error, setError] = useState("");

  /** The project as it is now, for work that finishes after it changed. */
  const latest = useRef(project);
  const projects = useRef(0);
  /** What the last explicit Scan looked at. */
  const scanned = useRef<{ files: Project["files"]; language: Language; result: ScanResult }>(undefined);

  /** Edited since the last result on screen. */
  const pending = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const fullScanMs = useRef(0);
  /** Only the newest upload, or choice of an example, may take effect. */
  const uploads = useRef(0);

  useEffect(() => {
    document.documentElement.dataset["theme"] = theme;
  }, [theme]);

  const change = (next: Opened) => {
    latest.current = next;
    setProject(next);
  };

  const requireCode = (upload: Upload) => {
    if (![...upload.files.keys()].some((path) => CODE.test(path)))
      throw new Error("no JavaScript or TypeScript file was found");
  };

  const open = (upload: Upload, example?: Example) => {
    requireCode(upload);
    scanner.cancel();
    clearTimeout(timer.current);
    pending.current.clear();
    setChecked(undefined);
    fullScanMs.current = 0;
    const id = ++projects.current;
    change({
      id,
      revision: 0,
      files: upload.files,
      uploadSkipped: upload.skipped,
      ...(example ? { example } : {}),
    });
    scanned.current = undefined;
    setResults(EMPTY);
    setFile([...upload.files.keys()].find((path) => CODE.test(path)));
    setSelected(undefined);
    setStarting(false);
    setTab("code");
  };

  const update = (upload: Upload) => {
    requireCode(upload);
    const { example: _, ...current } = latest.current!;
    change({
      ...current,
      revision: current.revision + 1,
      files: upload.files,
      uploadSkipped: upload.skipped,
    });
    setResults((r) => ({ ...r, stale: new Set(r.current?.findings.map((f) => f.file)) }));
    setFile((at) => (at && upload.files.has(at) ? at : [...upload.files.keys()].find((p) => CODE.test(p))));
  };

  const receive = (upload: Promise<Upload>, use: (upload: Upload) => void) => {
    setError("");
    const mine = ++uploads.current;
    upload.then(
      (files) => {
        if (mine !== uploads.current) return;
        try {
          use(files);
        } catch (reason) {
          setError(message(reason));
        }
      },
      (reason) => {
        if (mine === uploads.current) setError(message(reason));
      },
    );
  };

  /** An explicit scan; `undefined` if it was overtaken, cancelled or failed. */
  const scan = async (): Promise<ScanResult | undefined> => {
    const target = latest.current!;
    // what was typed stays pending until a result covers it: this scan may be cancelled or fail
    clearTimeout(timer.current);
    setError("");
    setBusy((n) => n + 1);
    try {
      const result = await scanner.scan(toSources(target), { language });
      if (result === "superseded" || latest.current!.id !== target.id) return undefined;
      fullScanMs.current = result.durationMs;
      result.skipped.push(...target.uploadSkipped);
      scanned.current = { files: target.files, language, result };
      // what was edited meanwhile no longer matches its line numbers
      const now = latest.current!.files;
      const edited = [...target.files.keys()].filter((path) => now.get(path) !== target.files.get(path));
      setResults((r) => ({ ...applyScan(r, result), stale: new Set(edited) }));
      setChecked({ files: target.files, language });
      if (latest.current === target) pending.current.clear();
      setTab("findings");
      return result;
    } catch (reason) {
      if (message(reason) !== "cancelled") setError(message(reason));
      return undefined;
    } finally {
      setBusy((n) => n - 1);
    }
  };

  const exportAs = async (format: "html" | "json") => {
    const last = scanned.current;
    const fresh = last && last.files === latest.current!.files && last.language === language;
    const result = fresh ? last.result : await scan();
    if (!result) return;
    if (format === "html") download("security-report.html", "text/html", toHtml(result));
    else download("security-report.json", "application/json", toJson(result));
  };

  const importReport = async (report: File) => {
    setError("");
    try {
      if (report.size > MAX_REPORT_BYTES) throw new Error("the report is over 20 MB");
      const parsed = parseJson(await report.text());
      setResults((r) => importBaseline(r, parsed));
    } catch (reason) {
      setError(message(reason));
    }
  };

  /** A check of what was typed. It never moves what results are compared with. */
  const check = async () => {
    const target = latest.current!;
    const [first, ...more] = pending.current;
    if (first === undefined) return;
    // two edited files, or a configuration file, can change anything
    const focus = fullScanMs.current >= LIVE_FULL_MS && !more.length && CODE.test(first) ? first : undefined;
    try {
      const result = await scanner.scan(toSources(target), { language, ...(focus ? { focus } : {}) }, true);
      // a newer edit has its own check coming
      if (result === "superseded" || latest.current !== target) return;
      pending.current.clear();
      if (!focus) fullScanMs.current = result.durationMs;
      result.skipped.push(...target.uploadSkipped);
      setResults((r) => applyLive(r, result, focus));
      // a check of one file has not looked at the rest: what was last fully checked stays as it was
      if (!focus) setChecked({ files: target.files, language });
    } catch (reason) {
      if (message(reason) !== "cancelled") setError(message(reason));
    }
  };

  const edit = (path: string, content: string) => {
    const current = latest.current!;
    if (current.files.get(path) === content) return;
    change({ ...current, files: new Map(current.files).set(path, content) });
    pending.current.add(path);
    clearTimeout(timer.current);
    timer.current = setTimeout(check, TYPING_PAUSE_MS);
  };

  const goTo = (at: { file: string; line: number; column: number }) => {
    if (!latest.current!.files.has(at.file)) return;
    setFile(at.file);
    setReveal({ file: at.file, line: at.line, column: at.column });
  };

  const select = (finding: Finding) => {
    setSelected(finding.fingerprint);
    goTo(finding);
    setTab("detail");
  };

  const gone = resolved(results);
  const outdated =
    results.current && checked && (checked.files !== project?.files || checked.language !== language);
  const finding = [
    ...(results.current?.findings ?? []),
    ...gone,
    ...(results.current?.suppressed ?? []),
  ].find((f) => f.fingerprint === selected);
  const pane = (name: (typeof TABS)[number]) =>
    `${tab === name ? "flex" : "hidden"} min-h-0 min-w-0 flex-col min-[1000px]:flex`;

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b border-(--line) px-3 py-2">
        <h1 className="m-0 mr-auto text-base font-semibold">Secure Coding Assistant</h1>
        {project && !starting && (
          <>
            <label>
              Language{" "}
              <select value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
                <option value="auto">Auto</option>
                <option value="javascript">JavaScript</option>
                <option value="typescript">TypeScript</option>
              </select>
            </label>
            <button type="button" className="button primary" disabled={busy > 0} onClick={scan}>
              {busy ? "Scanning…" : "Scan"}
            </button>
            {busy > 0 && (
              <button type="button" className="button" onClick={() => scanner.cancel()}>
                Cancel
              </button>
            )}
            {project.example && (
              <button
                type="button"
                className="button"
                onClick={() => update({ files: project.example!.fixed, skipped: [] })}
              >
                Apply the fixed version
              </button>
            )}
            <details className="relative">
              <summary className="button list-none">Files and reports</summary>
              <div className="absolute right-0 z-20 mt-1 flex w-80 flex-col gap-2 rounded-md border border-(--line) bg-(--panel) p-3 shadow-lg">
                <Pickers verb="Update" unzip={scanner.unzip} onUpload={(u) => receive(u, update)} />
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="button" onClick={() => exportAs("html")}>
                    Export HTML
                  </button>
                  <button type="button" className="button" onClick={() => exportAs("json")}>
                    Export JSON
                  </button>
                  <label className="button focus-within:outline-2 focus-within:outline-(--accent)">
                    Import baseline
                    <input
                      type="file"
                      accept=".json"
                      className="sr-only"
                      aria-label="Import baseline"
                      onChange={(e) => {
                        const report = e.target.files?.[0];
                        if (report) importReport(report);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {results.imported && (
                    <button
                      type="button"
                      className="button"
                      onClick={() => setResults(({ imported: _, ...rest }) => rest)}
                    >
                      Clear baseline
                    </button>
                  )}
                </div>
              </div>
            </details>
            <button type="button" className="button" onClick={() => setStarting(true)}>
              Open another
            </button>
          </>
        )}
        <button
          type="button"
          className="button"
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
        >
          {theme === "dark" ? "Light" : "Dark"} theme
        </button>
      </header>
      {error && (
        <p role="alert" className="critical m-0 border-b border-(--line) px-3 py-1">
          {error}
        </p>
      )}
      {(!project || starting) && (
        <main className="min-h-0 flex-1 overflow-auto">
          <Start
            unzip={scanner.unzip}
            onUpload={(u) => receive(u, open)}
            onExample={(example) =>
              receive(Promise.resolve({ files: example.vulnerable, skipped: [] }), (u) => open(u, example))
            }
            onBack={project ? () => setStarting(false) : undefined}
          />
        </main>
      )}
      {project && (
        // kept while the start page shows, so that the editor keeps its models
        <main className={starting ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
          <nav className="flex gap-1 border-b border-(--line) p-1 min-[1000px]:hidden" aria-label="Panes">
            {TABS.map((name) => (
              <button
                key={name}
                type="button"
                className="row text-center capitalize"
                aria-current={tab === name}
                onClick={() => setTab(name)}
              >
                {name}
              </button>
            ))}
          </nav>
          <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-1 min-[1000px]:grid-cols-[18rem_minmax(0,1fr)_26rem]">
            <section
              aria-label="Files and findings"
              className={`${pane("findings")} gap-3 overflow-auto border-r border-(--line) bg-(--panel) p-3`}
            >
              <div>
                <h2>Files</h2>
                <ul aria-label="Files" className="max-h-48 overflow-auto">
                  {[...project.files.keys()].sort().map((path) => (
                    <li key={path}>
                      <button
                        type="button"
                        className="row"
                        aria-current={path === file}
                        onClick={() => {
                          setFile(path);
                          setTab("code");
                        }}
                      >
                        {path}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              {outdated && (
                <p className="high m-0">
                  The code changed since the last full check; other results may be out of date. Press Scan.
                </p>
              )}
              <List
                result={results.current}
                resolved={gone}
                stale={results.stale}
                selected={selected}
                onSelect={select}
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
                  reveal={reveal}
                  theme={theme}
                  onChange={edit}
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
                  onStep={(step) => {
                    goTo(step);
                    setTab("code");
                  }}
                />
              ) : (
                <p className="text-(--dim)">
                  Choose a finding to see how the data gets there and how to fix it.
                </p>
              )}
            </section>
          </div>
        </main>
      )}
    </div>
  );
}
