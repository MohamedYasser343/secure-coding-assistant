import type { Finding, ScanResult } from "@sca/engine";
import { CODE } from "@sca/engine/files";
import { parseJson, toHtml, toJson } from "@sca/report";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Reveal } from "./editor/Editor.tsx";
import type { Example } from "./examples.ts";
import { type Actions, Header, type Language } from "./Header.tsx";
import { Start } from "./Start.tsx";
import { codeDownload, download } from "./state/download.ts";
import { merge, type Project, toSources } from "./state/project.ts";
import { applyLive, applyScan, EMPTY, importBaseline, type Results } from "./state/results.ts";
import { ConfirmDiscard } from "./ui/ConfirmDiscard.tsx";
import { useFileDrop, useLeaveWarning } from "./ui/hooks.ts";
import { initialTheme, rememberTheme, type Theme } from "./ui/theme.ts";
import { readDropped } from "./upload/drop.ts";
import type { Upload } from "./upload/types.ts";
import { type Tab, Workspace } from "./Workspace.tsx";
import { createScanner } from "./worker/client.ts";

const spawn = () => new Worker(new URL("./worker/engine.worker.ts", import.meta.url), { type: "module" });
const scanner = createScanner(spawn);
/** Its own worker, so that a zip does not wait behind a scan, nor get cancelled with it. */
const { unzip } = createScanner(spawn);

type Side = "vulnerable" | "fixed";
interface Opened extends Project {
  id: number;
  revision: number;
  /** Sorted; typing does not change which files there are. */
  paths: string[];
  example?: { pair: Example; side: Side };
}

const MAX_REPORT_BYTES = 20 * 1024 * 1024;
/** How long typing has to stop before the code is checked. */
const TYPING_PAUSE_MS = 400;
/** Up to this long a full scan, a live check is a full scan; beyond it, only the edited file. */
const LIVE_FULL_MS = 500;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function App() {
  const [project, setProject] = useState<Opened>();
  const [starting, setStarting] = useState(true);
  const [results, setResults] = useState<Results>(EMPTY);
  const [file, setFile] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [reveal, setReveal] = useState<Reveal>();
  const [language, setLanguage] = useState<Language>("auto");
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [tab, setTab] = useState<Tab>("findings");
  const [busy, setBusy] = useState(0);
  /** What the results on screen were computed from. */
  const [checked, setChecked] = useState<{ files: Project["files"]; language: Language }>();
  const [error, setError] = useState("");
  /** The contents the findings on screen were made from. */
  const [seen, setSeen] = useState<Project["files"]>(new Map());
  /** Files typed into since they were opened, updated or downloaded. */
  const edited = useRef(new Set<string>());
  const [dirty, setDirty] = useState(false);
  /** Waiting for the user to agree that edits are lost. */
  const [asking, setAsking] = useState<{ go(): void }>();
  const [reading, setReading] = useState(false);
  /** For scans started by work that finishes later. */
  const chosen = useRef(language);
  chosen.current = language;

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
  useLeaveWarning(dirty);

  const change = (next: Opened) => {
    latest.current = next;
    setProject(next);
  };

  /** Edits to `paths`, or to every file, no longer need keeping. */
  const saved = (paths?: Iterable<string>) => {
    if (!paths) edited.current.clear();
    else for (const path of paths) edited.current.delete(path);
    setDirty(edited.current.size > 0);
  };

  const unlessLosing = (lose: boolean, action: () => void) => {
    if (!lose) return action();
    // an upload made while the question was open takes over
    const mine = uploads.current;
    setAsking({ go: () => mine === uploads.current && action() });
  };

  const requireCode = (files: Project["files"]) => {
    if (![...files.keys()].some((path) => CODE.test(path)))
      throw new Error("no JavaScript or TypeScript file was found");
  };

  const open = (upload: Upload, pair?: Example) => {
    requireCode(upload.files);
    unlessLosing(edited.current.size > 0, () => {
      scanner.cancel();
      clearTimeout(timer.current);
      pending.current.clear();
      saved();
      setChecked(undefined);
      fullScanMs.current = 0;
      change({
        id: ++projects.current,
        revision: 0,
        files: upload.files,
        paths: [...upload.files.keys()].sort(),
        uploadSkipped: upload.skipped,
        ...(pair ? { example: { pair, side: "vulnerable" } } : {}),
      });
      scanned.current = undefined;
      setResults(EMPTY);
      setFile([...upload.files.keys()].find((path) => CODE.test(path)));
      setSelected(undefined);
      setStarting(false);
      setTab("code");
      scan();
    });
  };

  /** Other files for the open project. */
  const update = (next: Project, example?: Opened["example"]) => {
    const { example: _, ...current } = latest.current!;
    change({
      ...current,
      revision: current.revision + 1,
      files: next.files,
      paths: [...next.files.keys()].sort(),
      uploadSkipped: next.uploadSkipped,
      ...(example ? { example } : {}),
    });
    setResults((r) => ({ ...r, stale: new Set(r.current?.findings.map((f) => f.file)) }));
    setFile((at) => (at && next.files.has(at) ? at : [...next.files.keys()].find((p) => CODE.test(p))));
  };

  const replace = (upload: Upload) => {
    requireCode(upload.files);
    unlessLosing(edited.current.size > 0, () => {
      saved();
      update({ files: upload.files, uploadSkipped: upload.skipped });
    });
  };

  const add = (upload: Upload) => {
    const { files, written } = merge(latest.current!, upload);
    requireCode(files);
    unlessLosing(
      written.some((path) => edited.current.has(path)),
      () => {
        saved(written);
        update(merge(latest.current!, upload));
      },
    );
  };

  const toggleExample = () => {
    const { pair, side } = latest.current!.example!;
    const to: Side = side === "vulnerable" ? "fixed" : "vulnerable";
    unlessLosing(edited.current.size > 0, () => {
      saved();
      update({ files: pair[to], uploadSkipped: [] }, { pair, side: to });
      scan();
    });
  };

  const receive = (upload: Promise<Upload>, use: (upload: Upload) => void, fromDisk = true) => {
    setError("");
    setReading(fromDisk);
    const mine = ++uploads.current;
    upload.then(
      (files) => {
        if (mine !== uploads.current) return;
        setReading(false);
        try {
          use(files);
        } catch (reason) {
          setError(message(reason));
        }
      },
      (reason) => {
        if (mine !== uploads.current) return;
        setReading(false);
        setError(message(reason));
      },
    );
  };

  /** An explicit scan; `undefined` if it was overtaken, cancelled or failed. */
  const scan = async (): Promise<ScanResult | undefined> => {
    const target = latest.current!;
    const language = chosen.current;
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
      setSeen(target.files);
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
    const fresh = last && last.files === latest.current!.files && last.language === chosen.current;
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
    const language = chosen.current;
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
      setSeen((before) => (focus ? new Map(before).set(focus, target.files.get(focus)!) : target.files));
    } catch (reason) {
      if (message(reason) !== "cancelled") setError(message(reason));
    }
  };

  const edit = (path: string, content: string) => {
    const current = latest.current!;
    if (current.files.get(path) === content) return;
    change({ ...current, files: new Map(current.files).set(path, content) });
    pending.current.add(path);
    edited.current.add(path);
    setDirty(true);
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

  const outdated =
    results.current && checked && (checked.files !== project?.files || checked.language !== language);
  const openFile = useCallback((path: string) => {
    setFile(path);
    setTab("code");
  }, []);

  const showStart = !project || starting;
  const dragging = useFileDrop(showStart ? (what) => receive(readDropped(what, unzip), open) : undefined);

  const actions: Actions | undefined = showStart
    ? undefined
    : {
        language,
        scanning: busy > 0,
        example: project.example?.side,
        hasBaseline: Boolean(results.imported),
        unzip,
        onLanguage: setLanguage,
        onScan: scan,
        onCancel: () => scanner.cancel(),
        onToggleExample: toggleExample,
        onMerge: (u) => receive(u, add),
        onReplace: (u) => receive(u, replace),
        onDownloadCode: () => {
          const code = codeDownload(latest.current!.files);
          download(code.name, code.type, code.content);
          saved();
        },
        onExport: exportAs,
        onImport: importReport,
        onClearBaseline: () => setResults(({ imported: _, ...rest }) => rest),
        onOpenAnother: () => setStarting(true),
      };

  return (
    <div className="flex h-dvh flex-col">
      <Header
        theme={theme}
        onTheme={(next) => {
          setTheme(next);
          rememberTheme(next);
        }}
        actions={actions}
      />
      {error && (
        <div className="flex items-start gap-2 border-b border-(--line) px-3 py-1">
          <p role="alert" className="critical m-0 min-w-0 flex-1 break-words">
            {error}
          </p>
          <button type="button" className="button shrink-0 py-0" onClick={() => setError("")}>
            Dismiss
          </button>
        </div>
      )}
      {reading && (
        <p role="status" className="m-0 border-b border-(--line) px-3 py-1 text-(--dim)">
          Reading files…
        </p>
      )}
      {showStart && (
        <main className="min-h-0 flex-1 overflow-auto">
          <Start
            dragging={dragging}
            unzip={unzip}
            onUpload={(u) => receive(u, open)}
            onExample={(pair) =>
              receive(Promise.resolve({ files: pair.vulnerable, skipped: [] }), (u) => open(u, pair), false)
            }
            onPaste={(u) => receive(Promise.resolve(u), open, false)}
            onBack={project ? () => setStarting(false) : undefined}
          />
        </main>
      )}
      {asking && (
        <ConfirmDiscard
          onKeep={() => setAsking(undefined)}
          onDiscard={() => {
            setAsking(undefined);
            asking.go();
          }}
        />
      )}
      {project && (
        // kept while the start page shows, so that the editor keeps its models
        <Workspace
          hidden={starting}
          project={project}
          results={results}
          seen={seen}
          outdated={Boolean(outdated)}
          scanning={busy > 0}
          file={file}
          reveal={reveal}
          selected={selected}
          tab={tab}
          theme={theme}
          onTab={setTab}
          onOpenFile={openFile}
          onSelect={select}
          onStep={(step) => {
            goTo(step);
            setTab("code");
          }}
          onEdit={edit}
        />
      )}
    </div>
  );
}
