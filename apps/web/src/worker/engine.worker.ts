/// <reference lib="webworker" />
import { analyze } from "@sca/engine";
import { readZip } from "../upload/zip.ts";
import type { Request, Response } from "./protocol.ts";

self.onmessage = ({ data }: MessageEvent<Request>) => {
  let response: Response;
  try {
    const result = data.kind === "scan" ? analyze(data.files, data.options) : readZip(data.bytes);
    response = { id: data.id, result };
  } catch (error) {
    response = { id: data.id, error: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(response);
};
