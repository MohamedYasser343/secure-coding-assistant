import type { AnalyzeOptions } from "@sca/engine";
import { Menu } from "./Menu.tsx";
import { useMedia } from "./ui/hooks.ts";
import type { Theme } from "./ui/theme.ts";
import { Pickers } from "./upload/Pickers.tsx";
import type { Upload } from "./upload/types.ts";
import type { Unzip } from "./upload/zip-file.ts";

export type Language = NonNullable<AnalyzeOptions["language"]>;

/** What can be done with the open project. */
export interface Actions {
  language: Language;
  scanning: boolean;
  /** Which version of an example is showing; `undefined` when no example is open. */
  example: "vulnerable" | "fixed" | undefined;
  hasBaseline: boolean;
  unzip: Unzip;
  onLanguage(language: Language): void;
  onScan(): void;
  onCancel(): void;
  onToggleExample(): void;
  onMerge(upload: Promise<Upload>): void;
  onReplace(upload: Promise<Upload>): void;
  onDownloadCode(): void;
  onExport(format: "html" | "json"): void;
  onImport(report: File): void;
  onClearBaseline(): void;
  onOpenAnother(): void;
}

interface Props {
  theme: Theme;
  onTheme(theme: Theme): void;
  actions: Actions | undefined;
}

export function Header({ theme, onTheme, actions }: Props) {
  const phone = useMedia("(max-width: 639px)");
  const themeButton = (
    <button type="button" className="button" onClick={() => onTheme(theme === "dark" ? "light" : "dark")}>
      {theme === "dark" ? "Light" : "Dark"} theme
    </button>
  );
  const title = <h1 className="m-0 mr-auto text-base font-semibold">Secure Coding Assistant</h1>;
  const bar = "flex flex-wrap items-center gap-2 border-b border-(--line) px-3 py-2";
  if (!actions)
    return (
      <header className={bar}>
        {title}
        {themeButton}
      </header>
    );

  const language = (
    <label>
      Language{" "}
      <select value={actions.language} onChange={(e) => actions.onLanguage(e.target.value as Language)}>
        <option value="auto">Auto</option>
        <option value="javascript">JavaScript</option>
        <option value="typescript">TypeScript</option>
      </select>
    </label>
  );
  const toggle = actions.example && (
    <button type="button" className="button" onClick={actions.onToggleExample}>
      {actions.example === "fixed" ? "Back to the vulnerable version" : "Apply the fixed version"}
    </button>
  );
  const another = (
    <button type="button" className="button" onClick={actions.onOpenAnother}>
      Open another
    </button>
  );
  return (
    <header className={bar}>
      {title}
      {!phone && language}
      <button type="button" className="button primary" disabled={actions.scanning} onClick={actions.onScan}>
        {actions.scanning ? "Scanning…" : "Scan"}
      </button>
      {actions.scanning && (
        <button type="button" className="button" onClick={actions.onCancel}>
          Cancel
        </button>
      )}
      {!phone && toggle}
      <Menu label={phone ? "Menu" : "Files and reports"}>
        {phone && (
          <>
            {language}
            {toggle}
            {another}
            {themeButton}
            <hr className="m-0 w-full border-(--line)" />
          </>
        )}
        <Pickers
          verb="Update"
          unzip={actions.unzip}
          onFiles={actions.onMerge}
          onProject={actions.onReplace}
        />
        <div className="flex flex-wrap gap-2">
          <button type="button" className="button" onClick={actions.onDownloadCode}>
            Download code
          </button>
          <button type="button" className="button" onClick={() => actions.onExport("html")}>
            Export HTML
          </button>
          <button type="button" className="button" onClick={() => actions.onExport("json")}>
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
                if (report) actions.onImport(report);
                e.target.value = "";
              }}
            />
          </label>
          {actions.hasBaseline && (
            <button type="button" className="button" onClick={actions.onClearBaseline}>
              Clear baseline
            </button>
          )}
        </div>
      </Menu>
      {!phone && another}
      {!phone && themeButton}
    </header>
  );
}
