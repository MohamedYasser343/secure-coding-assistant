/** The three ways to hand over files; they open a project, or update the one that is open. */
import { readFiles } from "./read.ts";
import type { Upload } from "./types.ts";
import { openZip, type Unzip } from "./zip-file.ts";

interface Props {
  verb: "Upload" | "Update";
  unzip: Unzip;
  /** Picked files. */
  onFiles(upload: Promise<Upload>): void;
  /** A folder or a zip: a whole project. */
  onProject(upload: Promise<Upload>): void;
}

const picked = (files: FileList, folder: boolean) =>
  [...files].map((file) => ({
    path: folder ? file.webkitRelativePath : file.name,
    size: file.size,
    text: () => file.text(),
  }));

function Picker({
  label,
  onFiles,
  ...input
}: { label: string; onFiles(files: FileList): void } & Record<string, unknown>) {
  return (
    <label className="button focus-within:outline-2 focus-within:outline-(--accent)">
      {label}
      <input
        {...input}
        type="file"
        className="sr-only"
        aria-label={label}
        onChange={(event) => {
          const { files } = event.target;
          if (files?.length) onFiles(files);
          // so that choosing the same thing again is noticed
          event.target.value = "";
        }}
      />
    </label>
  );
}

export function Pickers({ verb, unzip, onFiles, onProject }: Props) {
  const whole = verb === "Upload" ? "Upload" : "Replace with";
  return (
    <div className="flex flex-wrap gap-2">
      <Picker label={`${verb} files`} multiple onFiles={(f) => onFiles(readFiles(picked(f, false), false))} />
      <Picker
        label={`${whole} folder`}
        webkitdirectory=""
        onFiles={(f) => onProject(readFiles(picked(f, true), true))}
      />
      <Picker label={`${whole} zip`} accept=".zip" onFiles={(f) => onProject(openZip(f[0]!, unzip))} />
    </div>
  );
}
