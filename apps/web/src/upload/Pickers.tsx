/** The three ways to hand over files; the same ones open a project and update it. */
import { readFiles } from "./read.ts";
import type { Upload } from "./types.ts";

const MAX_ZIP_BYTES = 20 * 1024 * 1024;

interface Props {
  verb: "Upload" | "Update";
  unzip(bytes: Uint8Array): Promise<Upload>;
  onUpload(upload: Promise<Upload>): void;
}

const picked = (files: FileList, folder: boolean) =>
  [...files].map((file) => ({
    path: folder ? file.webkitRelativePath : file.name,
    size: file.size,
    text: () => file.text(),
  }));

async function openZip(file: File, unzip: Props["unzip"]): Promise<Upload> {
  // turned away before it is read into memory
  if (file.size > MAX_ZIP_BYTES) throw new Error("the zip is over 20 MB");
  return unzip(new Uint8Array(await file.arrayBuffer()));
}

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

export function Pickers({ verb, unzip, onUpload }: Props) {
  return (
    <div className="flex flex-wrap gap-2">
      <Picker
        label={`${verb} files`}
        multiple
        onFiles={(f) => onUpload(readFiles(picked(f, false), false))}
      />
      <Picker
        label={`${verb} folder`}
        webkitdirectory=""
        onFiles={(f) => onUpload(readFiles(picked(f, true), true))}
      />
      <Picker label={`${verb} zip`} accept=".zip" onFiles={(f) => onUpload(openZip(f[0]!, unzip))} />
    </div>
  );
}
