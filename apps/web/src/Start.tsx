import { CODE, normalizePath } from "@sca/engine/files";
import { useState } from "react";
import { EXAMPLES, type Example } from "./examples.ts";
import { Pickers } from "./upload/Pickers.tsx";
import type { Upload } from "./upload/types.ts";

interface Props {
  unzip(bytes: Uint8Array): Promise<Upload>;
  onUpload(upload: Promise<Upload>): void;
  onExample(example: Example): void;
  onBack: (() => void) | undefined;
}

export function Start({ unzip, onUpload, onExample, onBack }: Props) {
  const [name, setName] = useState("snippet.ts");
  const [code, setCode] = useState("");
  const paste = () =>
    onUpload(Promise.resolve({ files: new Map([[normalizePath(name.trim()), code]]), skipped: [] }));
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
      <p>
        Check JavaScript and TypeScript for security problems. The code is analysed in this browser and never
        leaves your machine.
      </p>
      <section className="flex flex-col gap-2">
        <h2>Your project</h2>
        <Pickers verb="Upload" unzip={unzip} onUpload={onUpload} />
      </section>
      <section className="flex flex-col gap-2">
        <h2>Paste code</h2>
        <input type="text" aria-label="File name" value={name} onChange={(e) => setName(e.target.value)} />
        <textarea
          aria-label="Code"
          className="h-40 font-mono"
          spellCheck={false}
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <button
          type="button"
          className="button self-start"
          disabled={!code.trim() || !CODE.test(name.trim())}
          onClick={paste}
        >
          Open pasted code
        </button>
        {!CODE.test(name.trim()) && <p className="high">The name must end in .js, .ts, .jsx or .tsx.</p>}
      </section>
      <section className="flex flex-col gap-2">
        <h2>Or try one</h2>
        <select
          aria-label="Load a vulnerable example"
          value=""
          onChange={(e) => onExample(EXAMPLES.find((x) => x.id === e.target.value)!)}
        >
          <option value="">Load a vulnerable example…</option>
          {EXAMPLES.map((example) => (
            <option key={example.id} value={example.id}>
              {example.id}
            </option>
          ))}
        </select>
      </section>
      {onBack && (
        <button type="button" className="button self-start" onClick={onBack}>
          Back to the open project
        </button>
      )}
    </div>
  );
}
