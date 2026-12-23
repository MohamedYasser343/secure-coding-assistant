import type { Finding } from "@sca/engine";
import { useState } from "react";
import { Editor } from "./editor/Editor.tsx";
import type { Response } from "./worker/protocol.ts";

const SNIPPET = `import express from "express";
import { Pool } from "pg";

const pool = new Pool();
express().get("/users", (req, res) => {
  pool.query("SELECT * FROM users WHERE id = " + req.query.id);
});
`;

export function App() {
  const [findings, setFindings] = useState<Finding[]>([]);
  const scan = () => {
    const worker = new Worker(new URL("./worker/engine.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Response>) => {
      if ("result" in data && "findings" in data.result) setFindings(data.result.findings);
      worker.terminate();
    };
    worker.postMessage({ id: 1, kind: "scan", files: [{ path: "app.ts", content: SNIPPET }], options: {} });
  };
  return (
    <main>
      <button type="button" onClick={scan}>
        Scan
      </button>
      <Editor value={SNIPPET} language="typescript" />
      <ul>
        {findings.map((finding) => (
          <li key={finding.fingerprint}>
            {finding.ruleId} {finding.file}:{finding.line}
          </li>
        ))}
      </ul>
    </main>
  );
}
